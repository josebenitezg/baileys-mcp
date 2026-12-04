import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { Store, destination } from '../src/store.js'
import { execute } from '../src/actions.js'
import { readAttachment } from '../src/media.js'

const group = '120000000000000001@g.us'
const phone = '595000000000@s.whatsapp.net'
const lid = '1234@lid'
const msg = (jid, id, text) => ({
  key: { remoteJid: jid, id, fromMe: false },
  messageTimestamp: 7,
  message: { conversation: text }
})
const result = async (session, args) =>
  JSON.parse((await execute(session, args)).content[0].text)

test('el historial y los eventos en vivo comparten búsqueda, edición y revocación', () => {
  const store = new Store(':memory:')
  const original = msg(lid, 'one', 'primer mensaje')
  store.ingest({
    'messaging-history.set': {
      contacts: [{ id: lid, name: 'María', phoneNumber: phone }],
      messages: [original]
    }
  })
  store.ingest({ 'messages.upsert': { messages: [original] } })
  assert.equal(store.search('leer_mensajes', { chat: phone }).length, 1)
  assert.equal(
    store.search('buscar_contactos', { consulta: '595000' })[0].nombre,
    'María'
  )
  assert.equal(store.search('buscar_chats', { consulta: 'María' })[0].jid, lid)
  store.ingest({
    'messages.update': [
      {
        key: original.key,
        update: {
          message: { editedMessage: { message: { conversation: 'nuevo' } } }
        }
      }
    ]
  })
  assert.equal(store.search('buscar_mensajes', { consulta: 'nuevo' }).length, 1)
  store.ingest({ 'messages.delete': { keys: [original.key] } })
  assert.equal(store.raw({ remoteJid: phone, id: 'one' }), undefined)
  assert.deepEqual(store.search('leer_mensajes', { chat: phone }), [])
  store.db.close()
})

test('envío a grupo, cita y llamada Baileys por la misma herramienta', async () => {
  const store = new Store(':memory:')
  const original = msg(group, 'original', 'buen día')
  store.message(original)
  const calls = []
  const socket = {
    sendMessage: async (jid, body, opts) => {
      calls.push({ jid, body, opts })
      return msg(jid, 'sent', body.text)
    },
    groupFetchAllParticipating: async () => ({
      [group]: { id: group, subject: 'Equipo' }
    })
  }
  const session = { state: 'conectado', socket, store }
  assert.equal(
    (await result(session, { accion: 'listar_grupos', consulta: 'equipo' }))[0]
      .jid,
    group
  )
  assert.equal(
    (
      await result(session, {
        accion: 'enviar_texto',
        chat: group,
        id: 'original',
        texto: 'hola'
      })
    ).id,
    'sent'
  )
  assert.deepEqual(calls[0], {
    jid: group,
    body: { text: 'hola' },
    opts: { quoted: original }
  })
  const groups = await result(session, {
    accion: 'api',
    metodo: 'groupFetchAllParticipating'
  })
  assert.equal(groups[group].subject, 'Equipo')
  assert.equal(destination('+595 000 000 000'), phone)
  assert.throws(() => destination('Equipo'))
  await assert.rejects(
    execute(session, { accion: 'api', metodo: 'constructor' })
  )
  store.db.close()
})

test('el catálogo publica las firmas de mensajes, grupos, comunidades y canales', async () => {
  const help = await result(null, { accion: 'ayuda' })
  for (const method of [
    'sendMessage',
    'groupCreate',
    'communityLinkGroup',
    'newsletterFollow',
    'updateProfileStatus',
    'fetchMessageHistory'
  ])
    assert.ok(help.metodos.includes(method), method)
  assert.match(
    (await result(null, { accion: 'ayuda', metodo: 'sendMessage' })).firma,
    /AnyMessageContent/
  )
})

test('los adjuntos conservan sus bytes y el formato MCP correcto', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'baileys-media-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const [kind, mime, block] of [
    ['imageMessage', 'image/png', 'image'],
    ['audioMessage', 'audio/ogg; codecs=opus', 'audio'],
    ['documentMessage', 'application/pdf', 'resource_link'],
    ['videoMessage', 'video/mp4', 'resource_link']
  ]) {
    const data = Buffer.from('contenido de prueba')
    const message = { message: { [kind]: { mimetype: mime } } }
    const res = await readAttachment({
      message,
      directory,
      socket: {},
      inline: true,
      download: async () => Readable.from([data])
    })
    const info = JSON.parse(res.content[0].text)
    assert.deepEqual(readFileSync(info.archivo), data)
    assert.equal(res.content[1].type, block)
    assert.equal(res.content[1].mimeType, mime.split(';')[0])
    if (block !== 'resource_link')
      assert.deepEqual(Buffer.from(res.content[1].data, 'base64'), data)
  }
})

test('envía una imagen local con pie de foto en el formato de WhatsApp', async (t) => {
  const { default: sharp } = await import('sharp')
  const { generateWAMessageContent } = await import('baileys')
  const { default: pino } = await import('pino')
  const dir = mkdtempSync(join(tmpdir(), 'baileys-foto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const archivo = join(dir, 'foto de prueba.png')
  await sharp({
    create: { width: 20, height: 20, channels: 3, background: '#285276' }
  })
    .png()
    .toFile(archivo)
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  let received
  const socket = {
    sendMessage: async (jid, body) => {
      // Use the real encoder and replace only the upload to WhatsApp.
      received = await generateWAMessageContent(body, {
        logger: pino({ level: 'silent' }),
        upload: async () => ({
          mediaUrl: 'https://example.invalid/media',
          directPath: '/media'
        })
      })
      return {
        key: { remoteJid: jid, id: 'foto', fromMe: true },
        message: received,
        messageTimestamp: 42
      }
    }
  }
  const receipt = await result(
    { state: 'conectado', store, socket },
    { accion: 'enviar_imagen', chat: group, archivo, texto: 'Foto del equipo' }
  )
  assert.equal(receipt.jid, group)
  assert.equal(received.imageMessage.caption, 'Foto del equipo')
  assert.equal(received.imageMessage.mimetype, 'image/png')
  assert.ok(received.imageMessage.jpegThumbnail.length > 0)
  assert.equal(
    store.search('leer_mensajes', { chat: group })[0].tipo,
    'imageMessage'
  )
})
