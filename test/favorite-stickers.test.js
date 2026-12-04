import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import {
  encodeSyncdPatch,
  generateWAMessageContent,
  newLTHashState,
  proto
} from 'baileys'
import pino from 'pino'
import sharp from 'sharp'
import { execute } from '../src/actions.js'
import { FavoriteStickers, loadFavorites } from '../src/favorite-stickers.js'
import { Store } from '../src/store.js'

const digest = (data) => createHash('sha256').update(data).digest('base64')
const summary = (result) => JSON.parse(result.content[0].text)

test('lee páginas autenticadas, aplica bajas aunque el valor anterior diga favorito y rechaza parches dañados', async () => {
  const keyId = randomBytes(6).toString('base64')
  const key = { keyData: randomBytes(32) }
  const keys = { get: async () => ({ [keyId]: key }) }
  const { SET, REMOVE } = proto.SyncdMutation.SyncdOperation
  let state = newLTHashState()
  const patches = []
  for (const [sticker, operation, isFavorite] of [
    ['a', SET, true],
    ['b', SET, true],
    ['a', REMOVE, true],
    ['c', SET, true],
    ['c', SET, false],
    ['d', SET, true]
  ]) {
    const result = await encodeSyncdPatch(
      {
        type: 'regular_low',
        index: ['favoriteSticker', sticker],
        operation,
        apiVersion: 1,
        syncAction: {
          timestamp: state.version + 1,
          stickerAction: { isFavorite }
        }
      },
      keyId,
      state,
      async () => key
    )
    result.patch.version = { version: result.state.version }
    patches.push(result.patch)
    state = result.state
  }
  const socket = {
    async query(request) {
      const node = request.content[0].content[0]
      const version = Number(node.attrs.version)
      assert.equal(node.attrs.return_snapshot, String(version === 0))
      assert.equal(node.content, undefined)
      const content = patches.slice(version, version + 2).map((patch) => ({
        tag: 'patch',
        attrs: {},
        content: proto.SyncdPatch.encode(patch).finish()
      }))
      return {
        tag: 'iq',
        attrs: {},
        content: [
          {
            tag: 'sync',
            attrs: {},
            content: [
              {
                tag: 'collection',
                attrs: {
                  name: 'regular_low',
                  version: String(version),
                  has_more_patches: String(version + 2 < patches.length)
                },
                content
              }
            ]
          }
        ]
      }
    }
  }
  const items = await loadFavorites(socket, keys)
  assert.deepEqual(
    items.map((s) => s.key),
    ['d', 'b']
  )
  assert.equal(items[1].id, (await loadFavorites(socket, keys))[1].id)
  patches[0].patchMac[0] ^= 1
  await assert.rejects(loadFavorites(socket, keys), /verificar la lista/)
})

test('la galería pagina y entrega miniaturas aun cuando vence un archivo; envía el WebP animado elegido a un grupo con su cita', async (t) => {
  const size = 12
  const raw = Buffer.alloc(size * size * 2 * 3)
  raw.fill(220, size * size * 3)
  const animation = await sharp(raw, {
    raw: { width: size, height: size * 2, channels: 3, pageHeight: size }
  })
    .webp({ delay: [100, 200] })
    .toBuffer()
  const hash = digest(animation)
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const group = '1234@g.us'
  const original = {
    key: { remoteJid: group, id: 'origen' },
    messageTimestamp: 1,
    message: {
      stickerMessage: {
        directPath: '/copia',
        fileSha256: Buffer.from(hash, 'base64'),
        mimetype: 'image/webp'
      }
    }
  }
  store.message(original)
  const items = [
    {
      id: 'animado',
      key: hash,
      media: { directPath: '/vencido', mediaKey: 'dato-privado' }
    },
    { id: 'otro', key: digest('otro'), media: { directPath: '/distinto' } },
    { id: 'lottie', key: digest('lottie'), media: { isLottie: true } }
  ]
  let downloads = 0
  let loads = 0
  const favorites = new FavoriteStickers(
    async () => {
      loads++
      return [...items]
    },
    (key) => store.stickerOriginals(key),
    async (source) => {
      downloads++
      if (source.directPath === '/vencido') throw Error('410')
      return animation
    }
  )
  const calls = []
  const session = {
    state: 'conectado',
    favorites,
    store,
    socket: {
      async sendMessage(jid, body, options) {
        const message = await generateWAMessageContent(body, {
          logger: pino({ level: 'silent' }),
          upload: async () => ({
            mediaUrl: 'https://example.invalid/file',
            directPath: '/test'
          })
        })
        calls.push({ jid, body, options, message })
        return {
          key: { remoteJid: jid, fromMe: true, id: 'enviado' },
          messageTimestamp: 2,
          message
        }
      }
    }
  }
  const list = (args) =>
    execute(session, { accion: 'listar_stickers_favoritos', ...args })
  const send = (id_favorito) =>
    execute(session, {
      accion: 'enviar_sticker_favorito',
      chat: group,
      id: 'origen',
      id_favorito
    })
  const [first, parallel] = await Promise.all([
    list({ limite: 2 }),
    list({ limite: 2, vista_previa: false })
  ])
  assert.equal(loads, 1)
  assert.equal(parallel.content.length, 1)
  const { favoritos, total, siguiente_offset } = summary(first)
  assert.equal(total, 3)
  assert.equal(siguiente_offset, 2)
  assert.equal(favoritos[0].animado, true)
  assert.equal(favoritos[1].vista_previa, 'archivo no disponible')
  assert.equal(first.content[1].text, 'Sticker 1')
  assert.equal(
    (await sharp(Buffer.from(first.content[2].data, 'base64')).metadata())
      .format,
    'png'
  )
  assert.ok(!JSON.stringify(first).includes('dato-privado'))
  const before = downloads
  const last = summary(await list({ offset: 2, vista_previa: false }))
  assert.equal(last.favoritos[0].numero, 3)
  assert.equal(last.siguiente_offset, null)
  assert.equal(downloads, before)
  assert.equal(loads, 1)

  items.reverse()
  await send(favoritos[0].id_favorito)
  assert.equal(calls[0].jid, group)
  assert.deepEqual(calls[0].body.sticker, animation)
  assert.equal(calls[0].message.stickerMessage.isAnimated, true)
  assert.equal(
    Number(calls[0].message.stickerMessage.fileLength),
    animation.length
  )
  assert.equal(calls[0].options.quoted.key.id, 'origen')
  items.pop()
  await assert.rejects(send(favoritos[0].id_favorito), /ya no figura/)
  await assert.rejects(send(favoritos[1].id_favorito), /recuperar/)
  await assert.rejects(send('lottie'), /Lottie/)
  await assert.rejects(send(undefined), /id_favorito/)
  assert.equal(calls.length, 1)
})
