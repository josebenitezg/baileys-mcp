import { DatabaseSync } from 'node:sqlite'
import {
  BufferJSON,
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
      'INSERT OR REPLACE INTO messages VALUES (?,?,?,?,?,?,?,?)'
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
  chat(chat) {
    if (chat.id)
      this.saveChat.run(
        chat.id,
        chat.name || chat.subject || chat.displayName || null,
        Number(chat.conversationTimestamp || chat.lastMessageRecvTimestamp || 0)
      )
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
      for (const c of [
        ...(history.chats || []),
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
  search(action, { consulta = '', chat, limite = 30, offset = 0 }) {
    const like = '%' + consulta.replace(/[\\%_]/g, '\\$&') + '%'
    if (action === 'buscar_contactos')
      return this.db
        .prepare(
          `SELECT jid, name AS nombre, alias, phone AS telefono, lid
      FROM people WHERE (name LIKE ? ESCAPE '\\' OR alias LIKE ? ESCAPE '\\' OR jid LIKE ? ESCAPE '\\'
      OR phone LIKE ? ESCAPE '\\') AND jid NOT LIKE '%@g.us' ORDER BY coalesce(name,alias,jid),jid LIMIT ? OFFSET ?`
        )
        .all(like, like, like, like, limite, offset)
    if (action === 'buscar_chats' || action === 'listar_grupos')
      return this.db
        .prepare(
          `
      SELECT c.jid, coalesce(c.name,p.name,p.alias) AS nombre,c.ts AS ultima_actividad FROM chats c
      LEFT JOIN people p ON p.jid=c.jid
      WHERE (nombre LIKE ? ESCAPE '\\' OR c.jid LIKE ? ESCAPE '\\') AND (?=0 OR c.jid LIKE '%@g.us')
      ORDER BY c.ts DESC,c.jid LIMIT ? OFFSET ?`
        )
        .all(like, like, +(action === 'listar_grupos'), limite, offset)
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
