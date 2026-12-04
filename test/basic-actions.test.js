import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deflateSync } from 'node:zlib'
import sharp from 'sharp'
import pino from 'pino'
import {
  generateWAMessageContent,
  chatModificationToAppPatch,
  proto
} from 'baileys'
import { execute } from '../src/actions.js'
import { Store } from '../src/store.js'

const group = '1234@g.us',
  person = '123456789@s.whatsapp.net',
  alias = '3287@lid'
const run = async (session, args) =>
  JSON.parse((await execute(session, args)).content[0].text)
const message = (jid, id, ts, fromMe = false) => ({
  key: {
    remoteJid: jid,
    id,
    fromMe,
    ...(jid === group ? { participant: person } : {})
  },
  messageTimestamp: ts,
  message: { conversation: id }
})

function fixture(t) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const calls = []
  const session = {
    state: 'conectado',
    store,
    socket: {
      async sendMessage(jid, body, opts) {
        const encoded = await generateWAMessageContent(body, {
          logger: pino({ level: 'silent' }),
          upload: async () => ({
            mediaUrl: 'https://example.invalid/test',
            directPath: '/test'
          })
        })
        calls.push({ jid, body, opts, encoded })
        return {
          ...message(jid, 'test-' + calls.length, 100, true),
          message: encoded
        }
      },
      async chatModify(mod, jid) {
        calls.push({ jid, mod, patch: chatModificationToAppPatch(mod, jid) })
      }
    }
  }
  return { session, store, calls }
}
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wa-prueba-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('reacciona al mensaje original del grupo, cambia el emoji y quita la reacción', async (t) => {
  const { session, store, calls } = fixture(t)
  const target = message(group, 'original', 8)
  store.message(target)
  for (const emoji of ['❤️', '👩🏽‍💻', '']) {
    await run(session, {
      accion: 'reaccionar',
      chat: group,
      id: 'original',
      emoji
    })
    const { body, encoded, opts } = calls.at(-1)
    assert.deepEqual(body.react.key, target.key)
    assert.equal(encoded.reactionMessage.text, emoji)
    assert.deepEqual(opts, {})
  }
  for (const args of [
    { emoji: 'AA' },
    { emoji: '👍👍' },
    { emoji: '👍', id: 'perdido' },
    { emoji: '👍', id: undefined },
    {}
  ])
    await assert.rejects(
      run(session, {
        accion: 'reaccionar',
        chat: group,
        id: 'original',
        ...args
      })
    )
  assert.equal(calls.length, 3)
})

test('encuesta simple o múltiple valida opciones y llega al encoder de Baileys', async (t) => {
  const { session, calls } = fixture(t)
  const input = {
    accion: 'crear_encuesta',
    chat: group,
    texto: '¿Cuándo?',
    opciones: [' Hoy ', 'Mañana']
  }
  for (const multiple of [false, true]) {
    await run(session, { ...input, multiple })
    const { encoded } = calls.at(-1)
    const poll = encoded.pollCreationMessageV3 || encoded.pollCreationMessage
    assert.deepEqual(
      poll.options.map((o) => o.optionName),
      ['Hoy', 'Mañana']
    )
    assert.equal(poll.selectableOptionsCount, multiple ? 0 : 1)
  }
  for (const opciones of [
    [],
    ['sola'],
    ['Uno', ' uno '],
    [' ', 'dos'],
    Array(13).fill('x')
  ])
    await assert.rejects(run(session, { ...input, opciones }))
  assert.equal(calls.length, 2)
})

test('fija, silencia, archiva y marca chats; aplica también la operación inversa', async (t) => {
  const { session, store, calls } = fixture(t)
  store.message(message(group, 'último', 91))
  store.message({
    ...message(group, 'reaction', 92),
    message: { reactionMessage: { text: '🤣' } }
  })
  const before = Date.now()
  for (const activar of [true, false]) {
    for (const accion of [
      'fijar_chat',
      'silenciar_chat',
      'archivar_chat',
      'marcar_chat_leido'
    ]) {
      await run(session, { accion, chat: group, activar })
      const { mod, patch } = calls.at(-1)
      assert.equal(patch.index[1], group)
      if (accion === 'silenciar_chat' && activar)
        assert.ok(
          mod.mute >= before + 8 * 3600000 &&
            mod.mute <= Date.now() + 8 * 3600000
        )
      if (accion === 'silenciar_chat' && !activar) assert.equal(mod.mute, null)
      if (accion === 'fijar_chat') assert.equal(mod.pin, activar)
      if ('lastMessages' in mod)
        assert.equal(mod.lastMessages[0].key.id, 'último')
      if (accion === 'marcar_chat_leido')
        assert.equal(
          store.search('listar_chats', { solo_no_leidos: true }).length,
          activar ? 0 : 1
        )
    }
  }
  await run(session, {
    accion: 'silenciar_chat',
    chat: group,
    duracion: 'siempre'
  })
  assert.equal(calls.at(-1).patch.syncAction.muteAction.muteEndTimestamp, -1)
  await assert.rejects(
    run(session, { accion: 'archivar_chat', chat: person }),
    /sincronizado/
  )
  session.socket.chatModify = async () => {
    throw new Error('no autorizado')
  }
  await assert.rejects(
    run(session, { accion: 'marcar_chat_leido', chat: group }),
    /no autorizado/
  )
  assert.equal(store.search('listar_chats', { solo_no_leidos: true }).length, 1)
})

test('no leídos, pendientes y vista previa unen número y LID; leer no cambia el estado', async (t) => {
  const { session, store } = fixture(t)
  store.person({ id: alias, name: 'Contacto', phoneNumber: person })
  store.ingest({
    'messaging-history.set': {
      chats: [
        { id: alias, unreadCount: 3 },
        { id: group, markedAsUnread: true }
      ],
      messages: [message(alias, 'hola', 4), message(group, 'otro', 6)]
    }
  })
  store.message(message(person, 'respuesta', 5, true))
  assert.equal(
    (await run(session, { accion: 'listar_chats', solo_no_leidos: true }))
      .length,
    2
  )
  assert.deepEqual(
    await run(session, { accion: 'listar_chats', sin_responder: true }),
    []
  )
  store.message(message(alias, 'pregunta', 7))
  const [pending] = await run(session, {
    accion: 'buscar_chats',
    consulta: 'Contacto',
    sin_responder: true,
    solo_no_leidos: true
  })
  assert.equal(pending.ultimo_mensaje.vista_previa, 'pregunta')
  await run(session, { accion: 'leer_mensajes', chat: alias })
  store.ingest({ 'chats.update': [{ id: person, unreadCount: 0 }] })
  assert.equal(
    (await run(session, { accion: 'listar_chats', solo_no_leidos: true }))
      .length,
    1
  )
  assert.equal(
    (await run(session, { accion: 'listar_chats', sin_responder: true }))[0]
      .sin_leer,
    false
  )
  store.ingest({ 'chats.update': [{ id: person, unreadCount: -1 }] })
  assert.equal(
    (await run(session, { accion: 'listar_chats', solo_no_leidos: true }))
      .length,
    2
  )
})

test('recupera las marcas históricas sin sobrescribir actividad posterior ni estados en vivo', async (t) => {
  const { store } = fixture(t)
  const late = '222222@s.whatsapp.net',
    old = '333333@s.whatsapp.net'
  const history = proto.HistorySync.encode({
    syncType: 0,
    conversations: [person, late, old].map((id) => ({ id, unreadCount: 2 }))
  }).finish()
  const sample = {
    ...message('status@broadcast', 'bootstrap', 20),
    message: {
      protocolMessage: {
        historySyncNotification: {
          syncType: 'INITIAL_BOOTSTRAP',
          initialHistBootstrapInlinePayload: deflateSync(history)
        }
      }
    }
  }
  store.message(sample)
  for (const [jid, ts] of [
    [person, 10],
    [late, 30],
    [old, 8]
  ])
    store.message(message(jid, 'm', ts))
  store.chat({ id: old, unreadCount: 0 })
  await store.restoreReadState()
  const byId = Object.fromEntries(
    store.search('listar_chats', {}).map((r) => [r.jid, r])
  )
  assert.equal(byId[person].sin_leer, true)
  assert.equal(byId[person].lectura_actualizada, 20)
  assert.equal(byId[late].sin_leer, null)
  assert.equal(byId[old].sin_leer, false)
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 1)
})

test('envía audio, video y PDF con sus tipos correctos y conserva el nombre del documento', async (t) => {
  const { session, calls } = fixture(t)
  const dir = tempDir(t)
  const wav = Buffer.alloc(44 + 1600)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  for (const [action, name, data, kind] of [
    [
      'enviar_pdf',
      'presupuesto final.pdf',
      Buffer.from('%PDF-1.7\n%%EOF'),
      'documentMessage'
    ],
    ['enviar_audio', 'audio.wav', wav, 'audioMessage'],
    [
      'enviar_video',
      'video.mp4',
      Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'),
      'videoMessage'
    ]
  ]) {
    const archivo = join(dir, name)
    writeFileSync(archivo, data)
    await run(session, {
      accion: action,
      chat: person,
      archivo,
      ...(action === 'enviar_audio' ? {} : { texto: 'Adjunto' })
    })
    const media = calls.at(-1).encoded[kind]
    assert.equal(Number(media.fileLength), data.length)
    if (kind === 'documentMessage') assert.equal(media.fileName, name)
    if (kind !== 'audioMessage') assert.equal(media.caption, 'Adjunto')
  }
  await assert.rejects(
    run(session, {
      accion: 'enviar_audio',
      chat: person,
      archivo: join(dir, 'audio.wav'),
      nota_de_voz: true
    }),
    /Opus/
  )
  await assert.rejects(
    run(session, {
      accion: 'enviar_pdf',
      chat: person,
      archivo: join(dir, 'audio.wav')
    })
  )
  assert.equal(calls.length, 3)
})

test('sticker estático, sticker animado y reenvío de WebP válido conservan el formato', async (t) => {
  const dir = tempDir(t)
  const { session, calls } = fixture(t)
  const png = join(dir, 'foto.png')
  await sharp({
    create: { width: 40, height: 20, channels: 4, background: 'red' }
  })
    .png()
    .toFile(png)
  await run(session, { accion: 'enviar_sticker', chat: group, archivo: png })
  const still = calls.at(-1)
  assert.equal(still.encoded.stickerMessage.isAnimated, false)
  const meta = await sharp(still.body.sticker).metadata()
  assert.deepEqual(
    [meta.width, meta.height, meta.format, meta.hasAlpha],
    [512, 512, 'webp', true]
  )
  assert.ok(still.body.sticker.length <= 100 * 1024)
  const gif = join(dir, 'animado.gif')
  const raw = Buffer.alloc(18 * 24 * 2 * 3)
  raw.fill(241, 0, 18 * 24 * 3)
  await sharp(raw, {
    raw: { width: 18, height: 48, channels: 3, pageHeight: 24 }
  })
    .gif({ delay: [100, 200] })
    .toFile(gif)
  await run(session, { accion: 'enviar_sticker', chat: group, archivo: gif })
  const animation = calls.at(-1)
  assert.equal(animation.encoded.stickerMessage.isAnimated, true)
  const frames = await sharp(animation.body.sticker, {
    animated: true
  }).metadata()
  assert.deepEqual(
    [frames.width, frames.pageHeight, frames.pages, frames.delay],
    [512, 512, 2, [100, 200]]
  )
  const archivo = join(dir, 'recibido.webp')
  writeFileSync(archivo, animation.body.sticker)
  await run(session, { accion: 'enviar_sticker', chat: person, archivo })
  assert.deepEqual(calls.at(-1).body.sticker, { url: archivo })
  assert.equal(
    Number(calls.at(-1).encoded.stickerMessage.fileLength),
    statSync(archivo).size
  )
})
