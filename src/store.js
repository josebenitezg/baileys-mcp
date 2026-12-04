import { DatabaseSync } from 'node:sqlite'
import {
  BufferJSON,
  downloadAndProcessHistorySyncNotification,
  getHistoryMsg,
  proto,
  getContentType,
  jidNormalizedUser,
  normalizeMessageContent
} from 'baileys'

export function destination(input = '') {
  const value = input.trim()
  if (/^[+\d ()-]+$/.test(value)) {
    const digits = value.replace(/\D/g, '')
    if (/^[1-9]\d{5,14}$/.test(digits)) return digits + '@s.whatsapp.net'
  }
  if (
    /^[\w.-]+@(s\.whatsapp\.net|g\.us|lid|newsletter|broadcast|hosted|hosted\.lid)$/.test(
      value
    )
  )
    return value
  throw new Error(
    'Usá un número internacional o el ID exacto devuelto por la búsqueda.'
  )
}

function summary(message) {
  const content = normalizeMessageContent(message.message)
  const type = getContentType(content)
  if (!type) return null
  const payload = content[type]
  const text =
    typeof payload === 'string'
      ? payload
      : (payload?.text ??
        payload?.caption ??
        payload?.displayName ??
        payload?.name ??
        payload?.fileName ??
        '')
  return { type, text }
}

// Control events do not represent a new conversational turn.
const conversational =
  "kind NOT IN ('protocolMessage','reactionMessage','pollUpdateMessage','senderKeyDistributionMessage')"

function readSignal(chat) {
  if (chat.unreadCount > 0) return 1
  if (chat.unreadCount === -1 || chat.markedAsUnread === true) return -1
  if (chat.unreadCount === 0) return 0
  return undefined
}

export class Store {
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS people (jid TEXT PRIMARY KEY, name TEXT, alias TEXT, phone TEXT, lid TEXT);
      CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, name TEXT, ts INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS messages (jid TEXT, id TEXT, ts INTEGER, mine INTEGER, sender TEXT,
        kind TEXT, text TEXT, raw TEXT, PRIMARY KEY(jid,id));
      CREATE INDEX IF NOT EXISTS idx_messages_chat_time ON messages(jid,ts DESC);
      CREATE INDEX IF NOT EXISTS idx_people_lid ON people(lid);
      CREATE TABLE IF NOT EXISTS chat_read_state (jid TEXT PRIMARY KEY, unread INTEGER NOT NULL, observed INTEGER NOT NULL);
    `)
    const prepare = (sql) => this.db.prepare(sql)
    this.savePerson =
      prepare(`INSERT INTO people VALUES (?,?,?,?,?) ON CONFLICT(jid) DO UPDATE SET
      name=coalesce(excluded.name,name), alias=coalesce(excluded.alias,alias),
      phone=coalesce(excluded.phone,phone), lid=coalesce(excluded.lid,lid)`)
    this.saveChat =
      prepare(`INSERT INTO chats VALUES (?,?,?) ON CONFLICT(jid) DO UPDATE SET
      name=coalesce(excluded.name,name), ts=max(ts,excluded.ts)`)
    this.saveMessage = prepare(
      `INSERT INTO messages VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(jid,id) DO UPDATE SET
        ts=excluded.ts,mine=excluded.mine,sender=excluded.sender,kind=excluded.kind,text=excluded.text,raw=excluded.raw`
    )
    this.writeReadState =
      prepare(`INSERT OR REPLACE INTO chat_read_state(jid,unread,observed)
      SELECT $jid,$unread,$observed WHERE NOT EXISTS (
        SELECT 1 FROM chat_read_state WHERE jid=$jid AND observed>$observed)`)
    this.seedReadState = prepare(
      'INSERT OR IGNORE INTO chat_read_state VALUES(?,?,?)'
    )
    this.getAliases = prepare(
      'SELECT jid, phone, lid FROM people WHERE jid=? OR phone=? OR lid=?'
    )
    this.getRaw = prepare('SELECT raw FROM messages WHERE jid=? AND id=?')
  }
  aliases(jid) {
    return [
      ...new Set(
        [
          jid,
          ...this.getAliases
            .all(jid, jid, jid)
            .flatMap((row) => Object.values(row))
        ].filter(Boolean)
      )
    ]
  }
  raw(key) {
    if (!key?.remoteJid || !key.id) return
    for (const jid of this.aliases(key.remoteJid)) {
      const row = this.getRaw.get(jid, key.id)
      if (row) return JSON.parse(row.raw, BufferJSON.reviver)
    }
  }
  latestMessage(jid) {
    const ids = this.aliases(jid)
    const row = this.db
      .prepare(
        `SELECT raw FROM messages WHERE jid IN (${ids.map(() => '?')})
      AND ${conversational} ORDER BY ts DESC,rowid DESC LIMIT 1`
      )
      .get(...ids)
    if (row) return JSON.parse(row.raw, BufferJSON.reviver)
  }
  stickerOriginals(hash) {
    const rows = this.db.prepare(
      "SELECT raw FROM messages WHERE kind='stickerMessage' AND instr(raw,?)>0 ORDER BY ts DESC"
    )
    const sources = new Map()
    for (const { raw } of rows.iterate(hash)) {
      const message = proto.WebMessageInfo.fromObject(
        JSON.parse(raw, BufferJSON.reviver)
      )
      const sticker = normalizeMessageContent(message.message)?.stickerMessage
      if (
        !sticker?.fileSha256 ||
        Buffer.from(sticker.fileSha256).toString('base64') !== hash
      ) continue
      const path = sticker.directPath || sticker.url
      if (path && !sources.has(path)) sources.set(path, sticker)
      if (sources.size === 3) break
    }
    return sources.values()
  }
  setReadState(jid, unread, time) {
    this.writeReadState.run({ jid, unread: Number(unread), observed: time })
  }
  async restoreReadState() {
    // Older installations retained the bootstrap notification but not its chat flags.
    if (this.db.prepare('PRAGMA user_version').get().user_version >= 1) return
    const snapshot = this.db
      .prepare(
        `SELECT ts,raw FROM messages WHERE kind='protocolMessage'
      AND json_extract(raw,'$.message.protocolMessage.historySyncNotification.syncType') IN ('INITIAL_BOOTSTRAP',0)
      ORDER BY ts DESC LIMIT 1`
      )
      .get()
    if (snapshot) {
      const message = proto.WebMessageInfo.fromObject(
        JSON.parse(snapshot.raw, BufferJSON.reviver)
      )
      const { chats } = await downloadAndProcessHistorySyncNotification(
        getHistoryMsg(message.message),
        { signal: AbortSignal.timeout(15000) }
      )
      if (!this.db.isOpen) return
      const seed = this.db.prepare(
        `INSERT OR IGNORE INTO chat_read_state SELECT jid,?,? FROM chats WHERE jid=? AND ts<=?`
      )
      this.db.exec('BEGIN')
      try {
        for (const chat of chats) {
          const signal = readSignal(chat)
          if (chat.id && signal !== undefined)
            seed.run(signal, snapshot.ts * 1000, chat.id, snapshot.ts)
        }
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
    this.db.exec('PRAGMA user_version=1')
  }
  person(contact) {
    if (contact.id)
      this.savePerson.run(
        jidNormalizedUser(contact.id),
        contact.name || null,
        contact.notify || contact.verifiedName || contact.username || null,
        contact.phoneNumber || null,
        contact.lid || null
      )
  }
  chat(chat, historical = false) {
    if (!chat.id) return
    this.saveChat.run(
      chat.id,
      chat.name || chat.subject || chat.displayName || null,
      Number(chat.conversationTimestamp || chat.lastMessageRecvTimestamp || 0)
    )
    const signal = readSignal(chat)
    if (signal !== undefined) {
      if (historical) this.seedReadState.run(chat.id, signal, Date.now())
      else this.setReadState(chat.id, signal, Date.now())
    } else if (
      !historical &&
      (chat.unreadCount === null || chat.markedAsUnread === false)
    ) {
      this.db
        .prepare(
          'UPDATE chat_read_state SET unread=0,observed=? WHERE jid=? AND unread=-1'
        )
        .run(Date.now(), chat.id)
    }
  }
  message(msg) {
    const { remoteJid: jid, id, fromMe, participant } = msg.key || {}
    const data = summary(msg)
    if (!jid || !id || !data) return
    const ts = Number(msg.messageTimestamp || 0)
    this.saveChat.run(jid, null, ts)
    if (!fromMe && msg.pushName)
      this.person({ id: participant || jid, notify: msg.pushName })
    this.saveMessage.run(
      jid,
      id,
      ts,
      +!!fromMe,
      participant || null,
      data.type,
      data.text,
      JSON.stringify(msg, BufferJSON.replacer)
    )
  }
  ingest(events) {
    this.db.exec('BEGIN')
    try {
      const history = events['messaging-history.set'] || {}
      for (const c of [
        ...(history.contacts || []),
        ...(events['contacts.upsert'] || []),
        ...(events['contacts.update'] || [])
      ])
        this.person(c)
      const maps = [...(history.lidPnMappings || [])]
      if (events['lid-mapping.update']) maps.push(events['lid-mapping.update'])
      for (const { lid, pn } of maps)
        if (lid && pn) this.person({ id: lid, lid, phoneNumber: pn })
      for (const c of history.chats || []) this.chat(c, true)
      for (const c of [
        ...(events['chats.upsert'] || []),
        ...(events['chats.update'] || []),
        ...(events['groups.upsert'] || []),
        ...(events['groups.update'] || [])
      ])
        this.chat(c)
      for (const m of [
        ...(history.messages || []),
        ...(events['messages.upsert']?.messages || [])
      ])
        this.message(m)
      for (const { key, update } of events['messages.update'] || []) {
        if (update.message === undefined) continue
        if (update.message === null) this.remove(key)
        else {
          const previous = this.raw(key)
          this.message({ ...previous, ...update, key })
        }
      }
      const removed = events['messages.delete']
      for (const key of removed?.keys || []) this.remove(key)
      if (removed?.all)
        this.db.prepare('DELETE FROM messages WHERE jid=?').run(removed.jid)
      for (const jid of events['chats.delete'] || []) {
        this.db.prepare('DELETE FROM messages WHERE jid=?').run(jid)
        this.db.prepare('DELETE FROM chats WHERE jid=?').run(jid)
        this.db.prepare('DELETE FROM chat_read_state WHERE jid=?').run(jid)
      }
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  remove(key) {
    for (const jid of this.aliases(key.remoteJid))
      this.db
        .prepare('DELETE FROM messages WHERE jid=? AND id=?')
        .run(jid, key.id)
  }
  search(
    action,
    {
      consulta = '',
      chat,
      limite = 30,
      offset = 0,
      solo_no_leidos = false,
      sin_responder = false
    }
  ) {
    const like = '%' + consulta.replace(/[\\%_]/g, '\\$&') + '%'
    if (action === 'buscar_contactos')
      return this.db
        .prepare(
          `SELECT jid, name AS nombre, alias, phone AS telefono, lid
      FROM people WHERE (name LIKE ? ESCAPE '\\' OR alias LIKE ? ESCAPE '\\' OR jid LIKE ? ESCAPE '\\'
      OR phone LIKE ? ESCAPE '\\') AND jid NOT LIKE '%@g.us' ORDER BY coalesce(name,alias,jid),jid LIMIT ? OFFSET ?`
        )
        .all(like, like, like, like, limite, offset)
    if (action === 'buscar_chats' || action === 'listar_chats') {
      const rows = this.db
        .prepare(
          `
        WITH individual AS (
          SELECT c.jid, c.ts, coalesce(c.name,p.name,p.alias) AS nombre,
            coalesce(p.phone, (SELECT coalesce(alias.phone,alias.jid) FROM people alias
              WHERE alias.lid=c.jid AND (alias.phone IS NOT NULL OR alias.jid LIKE '%@s.whatsapp.net') LIMIT 1),c.jid) AS thread,
            r.unread,r.observed,r.rowid AS read_sequence, m.id,m.ts AS sent,m.mine,m.kind,substr(m.text,1,160) AS preview,m.rowid AS sequence
          FROM chats c LEFT JOIN people p ON p.jid=c.jid LEFT JOIN chat_read_state r ON r.jid=c.jid
          LEFT JOIN messages m ON m.rowid=(SELECT rowid FROM messages WHERE jid=c.jid AND ${conversational}
            ORDER BY ts DESC,rowid DESC LIMIT 1)
        ), ranked AS (
          SELECT *,max(ts) OVER(PARTITION BY thread) AS ultima_actividad,
            first_value(unread) OVER(PARTITION BY thread ORDER BY observed DESC,read_sequence DESC) AS read_state,
            max(observed) OVER(PARTITION BY thread) AS updated,
            first_value(nombre) OVER(PARTITION BY thread ORDER BY nombre IS NULL,ts DESC,jid) AS display_name,
            max(coalesce(nombre LIKE ? ESCAPE '\\',0) OR jid LIKE ? ESCAPE '\\' OR thread LIKE ? ESCAPE '\\') OVER(PARTITION BY thread) AS matches,
            row_number() OVER(PARTITION BY thread ORDER BY sent DESC,sequence DESC,ts DESC,jid) AS position
          FROM individual
        ) SELECT * FROM ranked WHERE position=1 AND matches AND (?=0 OR read_state!=0)
          AND (?=0 OR (mine=0 AND (thread LIKE '%@s.whatsapp.net' OR thread LIKE '%@lid' OR thread LIKE '%@hosted.lid' OR thread LIKE '%@hosted')))
          ORDER BY ultima_actividad DESC,jid LIMIT ? OFFSET ?
      `
        )
        .all(like, like, like, +solo_no_leidos, +sin_responder, limite, offset)
      return rows.map((row) => ({
        jid: row.jid,
        nombre: row.display_name,
        ultima_actividad: row.ultima_actividad,
        sin_leer: row.read_state == null ? null : !!row.read_state,
        lectura_actualizada:
          row.updated == null ? null : Math.floor(row.updated / 1000),
        ultimo_mensaje: row.id
          ? {
              id: row.id,
              timestamp: row.sent,
              propio: !!row.mine,
              tipo: row.kind,
              vista_previa: row.preview
            }
          : null
      }))
    }
    const jids = chat ? this.aliases(destination(chat)) : []
    const filter = jids.length
      ? 'AND jid IN (' + jids.map(() => '?').join(',') + ')'
      : ''
    return this.db
      .prepare(
        `SELECT jid,id,ts AS timestamp,mine AS propio,sender AS participante,kind AS tipo,text AS texto
      FROM messages WHERE text LIKE ? ESCAPE '\\' ${filter} ORDER BY ts DESC,jid,id DESC LIMIT ? OFFSET ?`
      )
      .all(like, ...jids, limite, offset)
  }
}
