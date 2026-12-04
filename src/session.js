import { createHash } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  initAuthCreds,
  jidNormalizedUser,
  proto
} from 'baileys'
import QRCode from 'qrcode'
import pino from 'pino'
import { dataDir, pairingPage, qrPath } from './paths.js'
import { Store } from './store.js'
import { FavoriteStickers, loadFavorites } from './favorite-stickers.js'

function authState(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS auth (kind TEXT, id TEXT, value TEXT, PRIMARY KEY(kind,id))'
  )
  const write = db.prepare('INSERT OR REPLACE INTO auth VALUES (?,?,?)')
  const remove = db.prepare('DELETE FROM auth WHERE kind=? AND id=?')
  const read = db.prepare('SELECT value FROM auth WHERE kind=? AND id=?')
  const load = (kind, id) =>
    JSON.parse(read.get(kind, id)?.value || 'null', BufferJSON.reviver)
  const creds = load('session', 'creds') || initAuthCreds()
  const save = (kind, id, value) =>
    write.run(kind, id, JSON.stringify(value, BufferJSON.replacer))
  return {
    creds,
    saveCreds: () => save('session', 'creds', creds),
    keys: {
      async get(kind, ids) {
        const result = {}
        for (const id of ids) {
          const value = load(kind, id)
          if (value)
            result[id] =
              kind === 'app-state-sync-key'
                ? proto.Message.AppStateSyncKeyData.fromObject(value)
                : value
        }
        return result
      },
      async set(data) {
        db.exec('BEGIN')
        try {
          for (const [kind, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries))
              value == null ? remove.run(kind, id) : save(kind, id, value)
          }
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      }
    }
  }
}

function replace(path, data) {
  writeFileSync(path + '.tmp', data, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

export class Session {
  db = new DatabaseSync(join(dataDir, 'session.sqlite'))
  state = 'desconectado'
  generation = 0
  retries = 0
  logger = pino({ level: 'silent' })

  constructor() {
    this.auth = authState(this.db)
    this.render('desconectado')
    if (this.auth.creds.me) this.connect()
  }
  render(state, png) {
    this.state = state
    this.hasQR = !!png
    if (png) replace(qrPath, png)
    else rmSync(qrPath, { force: true })
    const body = png
      ? '<p>En tu teléfono, abrí WhatsApp → Dispositivos vinculados → Vincular un dispositivo.</p><img alt="QR de WhatsApp" src="data:image/png;base64,' +
        png.toString('base64') +
        '">'
      : '<p>' +
        ({
          conectado: 'WhatsApp está vinculado. Ya podés usarlo desde tu asistente.',
          conectando: 'Conectando con WhatsApp…',
          reconectando: 'Restableciendo la conexión…',
          desconectado: 'Usá la acción vincular en tu asistente para pedir un QR.'
        }[state] || 'Esperando a WhatsApp…') +
        '</p>'
    replace(
      pairingPage,
      '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        (state === 'conectado'
          ? ''
          : '<meta http-equiv="refresh" content="3">') +
        '<title>Vincular WhatsApp</title><style>body{font:18px system-ui;margin:8vh auto;padding:0 24px;max-width:580px;color:#17241e}img{width:min(100%,420px);height:auto;image-rendering:pixelated}</style><h1>Vincular WhatsApp</h1>' +
        body +
        '</html>'
    )
  }
  status() {
    return {
      estado: this.state,
      ...(this.lastCode ? { codigo_desconexion: this.lastCode } : {}),
      ...(this.hasQR ? { pagina: pairingPage, imagen: qrPath } : {})
    }
  }
  storeFor(socket) {
    const id = socket.user?.id || this.auth.creds.me?.id
    if (!id) return
    if (!this.store) {
      const account = createHash('sha256')
        .update(jidNormalizedUser(id))
        .digest('hex')
        .slice(0, 24)
      this.store = new Store(join(dataDir, 'chats-' + account + '.sqlite'))
      this.store.restoreReadState().catch(() => {
        // Expired bootstrap media is optional. Live chat updates still populate the filter.
        console.error('Historial de lectura previo no disponible. Se usarán las actualizaciones de WhatsApp.')
      })
    }
    return this.store
  }
  connect() {
    clearTimeout(this.timer)
    this.timer = null
    const generation = ++this.generation
    this.render('conectando')
    const socket = makeWASocket({
      auth: this.auth,
      logger: this.logger,
      browser: Browsers.macOS('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: true,
      getMessage: async (key) => this.store?.raw(key)?.message
    })
    this.socket = socket
    const keys = this.auth.keys
    this.favorites = new FavoriteStickers(
      () => loadFavorites(socket, keys),
      (hash) =>
        this.socket === socket && this.store
          ? this.store.stickerOriginals(hash)
          : []
    )
    socket.ev.on('creds.update', () => {
      if (generation === this.generation) this.auth.saveCreds()
    })
    socket.ev.process((events) => {
      if (generation === this.generation) this.storeFor(socket)?.ingest(events)
    })
    socket.ev.on(
      'connection.update',
      async ({ connection, qr, lastDisconnect }) => {
        if (generation !== this.generation) return
        if (qr) {
          const nonce = (this.qrNonce = Symbol())
          const png = await QRCode.toBuffer(qr, { width: 520, margin: 4 })
          if (generation === this.generation && this.qrNonce === nonce)
            this.render('esperando_qr', png)
        }
        if (connection === 'open') {
          this.qrNonce = null
          this.retries = 0
          this.lastCode = null
          this.storeFor(socket)
          this.render('conectado')
        }
        if (connection === 'close') {
          this.qrNonce = null
          this.socket = null
          this.favorites = null
          this.lastCode = lastDisconnect?.error?.output?.statusCode
          const {
            loggedOut,
            badSession,
            forbidden,
            multideviceMismatch,
            connectionReplaced,
            restartRequired
          } = DisconnectReason
          if (
            [
              loggedOut,
              badSession,
              forbidden,
              multideviceMismatch,
              connectionReplaced
            ].includes(this.lastCode)
          ) {
            if (
              [loggedOut, badSession, multideviceMismatch].includes(
                this.lastCode
              )
            ) {
              this.db.exec('DELETE FROM auth')
              this.auth = authState(this.db)
              this.store?.db.close()
              this.store = null
            }
            this.generation++
            this.render('desconectado')
          } else {
            this.render('reconectando')
            const wait =
              this.lastCode === restartRequired
                ? 100
                : Math.min(30000, 1000 * 2 ** Math.min(5, this.retries++))
            this.timer = setTimeout(() => this.connect(), wait)
          }
        }
      }
    )
  }
  async pair() {
    if (this.state === 'desconectado') this.connect()
    for (
      let n = 0;
      n < 100 && ['conectando', 'reconectando'].includes(this.state);
      n++
    )
      await delay(180)
    const content = [{ type: 'text', text: JSON.stringify(this.status()) }]
    if (this.hasQR)
      content.push({
        type: 'image',
        mimeType: 'image/png',
        data: readFileSync(qrPath, 'base64')
      })
    return { content }
  }
}
