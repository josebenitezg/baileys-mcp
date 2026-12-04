import { createHash } from 'node:crypto'
import {
  decodePatches,
  decodeSyncdMutations,
  decodeSyncdSnapshot,
  downloadContentFromMessage,
  downloadExternalPatch,
  extractSyncdPatches,
  getBinaryNodeChild,
  newLTHashState,
  proto
} from 'baileys'
import sharp from 'sharp'

const collection = 'regular_low'
const remove = proto.SyncdMutation.SyncdOperation.REMOVE
const incomplete =
  'No se pudo verificar la lista de favoritos. Volvé a consultarla.'
const unavailable = 'WhatsApp no pudo recuperar el archivo de este favorito.'
const maxBytes = 4 * 1024 * 1024
const strictLogger = {
  warn() {
    throw new Error(incomplete)
  }
}

function applyFavorite(favorites, { index, syncAction }, removed = false) {
  if (index[0] !== 'favoriteSticker' || typeof index[1] !== 'string') return
  const key = index[1]
  const media = syncAction.value?.stickerAction
  if (removed || !media?.isFavorite) {
    favorites.delete(key)
    return
  }
  favorites.set(key, {
    key,
    id: createHash('sha256').update(key).digest('base64url'),
    time: Number(syncAction.value.timestamp) || 0,
    media
  })
}

async function applyPatch(patch, state, favorites, getKey, options) {
  if (Number(patch.version.version) !== state.version + 1)
    throw new Error(incomplete)
  if (patch.externalMutations) {
    const extra = await downloadExternalPatch(patch.externalMutations, options)
    patch.mutations.push(...extra.mutations)
    patch.externalMutations = null
  }
  // decodePatches clears the array on the patch and omits each operation in its result.
  const mutations = patch.mutations
  const decoded = await decodePatches(
    collection,
    [patch],
    state,
    getKey,
    options,
    undefined,
    strictLogger,
    true
  )
  const hasRemovals = mutations.some((m) => m.operation === remove)
  if (hasRemovals && mutations.some((m) => m.operation !== remove)) {
    // A mixed patch can remove and re-add the very same favorite. Replay it in order.
    for (const mutation of mutations) {
      await decodeSyncdMutations(
        [mutation],
        newLTHashState(),
        getKey,
        (value) =>
          applyFavorite(favorites, value, mutation.operation === remove),
        true
      )
    }
  } else {
    for (const value of Object.values(decoded.mutationMap))
      applyFavorite(favorites, value, hasRemovals)
  }
  return decoded.state
}

// Read a separate authenticated view. The socket keeps its normal sync cursor.
export async function loadFavorites(socket, keys) {
  const favorites = new Map()
  const getKey = async (id) => (await keys.get('app-state-sync-key', [id]))[id]
  const options = { signal: AbortSignal.timeout(30000) }
  let state = newLTHashState()
  try {
    for (;;) {
      options.signal.throwIfAborted()
      const before = state.version
      const reply = await socket.query(
        {
          tag: 'iq',
          attrs: {
            type: 'set',
            to: 's.whatsapp.net',
            xmlns: 'w:sync:app:state'
          },
          content: [
            {
              tag: 'sync',
              attrs: {},
              content: [
                {
                  tag: 'collection',
                  attrs: {
                    name: collection,
                    version: String(before),
                    return_snapshot: String(before === 0)
                  }
                }
              ]
            }
          ]
        },
        10000
      )
      const node = getBinaryNodeChild(
        getBinaryNodeChild(reply, 'sync'),
        'collection'
      )
      if (
        node?.attrs.name !== collection ||
        node.attrs.type === 'error' ||
        getBinaryNodeChild(node, 'error')
      )
        throw new Error(incomplete)
      const page = (await extractSyncdPatches(reply, options))[collection]
      if (page.snapshot) {
        const decoded = await decodeSyncdSnapshot(
          collection,
          page.snapshot,
          getKey,
          undefined,
          true,
          strictLogger
        )
        state = decoded.state
        favorites.clear()
        for (const mutation of Object.values(decoded.mutationMap))
          applyFavorite(favorites, mutation)
      }
      for (const patch of page.patches) {
        state = await applyPatch(patch, state, favorites, getKey, options)
      }
      if (!page.hasMorePatches) {
        if (
          !page.snapshot &&
          !page.patches.length &&
          Number(node.attrs.version || 0) > state.version
        )
          throw new Error(incomplete)
        return [...favorites.values()].sort(
          (a, b) => b.time - a.time || a.id.localeCompare(b.id)
        )
      }
      if (state.version <= before) throw new Error(incomplete)
    }
  } catch {
    throw new Error(incomplete)
  }
}

async function download(media, signal) {
  if (
    !media.mediaKey?.length ||
    !(media.directPath || media.url) ||
    Number(media.fileLength) > maxBytes
  )
    throw new Error(unavailable)
  const stream = await downloadContentFromMessage(media, 'sticker', {
    options: { signal }
  })
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > maxBytes) throw new Error(unavailable)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export class FavoriteStickers {
  constructor(load, findOriginals, downloadMedia = download) {
    this.load = load
    this.findOriginals = findOriginals
    this.downloadMedia = downloadMedia
  }

  async catalog(fresh) {
    if (!this.pending && (fresh || !this.items || Date.now() >= this.expires)) {
      this.pending = this.load()
        .then((items) => {
          this.items = items
          this.expires = Date.now() + 60000
          return items
        })
        .finally(() => {
          this.pending = null
        })
    }
    return this.pending || this.items
  }

  async file({ key, media }) {
    if (media.isLottie) throw new Error('Este sticker usa el formato Lottie.')
    const signal = AbortSignal.timeout(14000)
    const hash = /^[A-Za-z0-9+/]{43}=$/.test(key) ? key : undefined
    const tryMedia = async (source) => {
      const data = await this.downloadMedia(
        source,
        AbortSignal.any([signal, AbortSignal.timeout(4500)])
      )
      if (hash && createHash('sha256').update(data).digest('base64') !== hash)
        throw new Error(unavailable)
      const info = await sharp(data).metadata()
      if (info.format !== 'webp' || !info.width || !info.height)
        throw new Error(unavailable)
      return {
        sticker: data,
        mimetype: 'image/webp',
        width: info.width,
        height: info.pageHeight || info.height,
        isAnimated: (info.pages || 1) > 1
      }
    }
    try {
      return await tryMedia(media)
    } catch {
      if (hash && !signal.aborted) {
        for (const original of this.findOriginals(hash)) {
          if (signal.aborted) break
          try {
            return await tryMedia(original)
          } catch {
            /* Try another copy of the same file. */
          }
        }
      }
      throw new Error(unavailable)
    }
  }

  async forSending(id) {
    const item = (await this.catalog(true)).find((item) => item.id === id)
    if (!item)
      throw new Error(
        'Ese sticker ya no figura en tus favoritos. Volvé a listar los favoritos.'
      )
    return this.file(item)
  }

  async list({ offset = 0, limite = 6, vista_previa = true }) {
    const items = await this.catalog(offset === 0)
    const page = items.slice(
      offset,
      offset + (vista_previa ? Math.min(limite, 8) : limite)
    )
    const previews = await Promise.all(
      page.map(async (item, i) => {
        const entry = { numero: offset + i + 1, id_favorito: item.id }
        if (item.media.isLottie)
          return {
            entry: { ...entry, formato: 'lottie', vista_previa: 'sin soporte' }
          }
        if (!vista_previa) return { entry }
        try {
          const file = await this.file(item)
          const thumbnail = await sharp(file.sticker)
            .resize({ width: 144, height: 144, fit: 'inside' })
            .png()
            .toBuffer()
          return {
            entry: {
              ...entry,
              animado: file.isAnimated,
              vista_previa: 'disponible'
            },
            image: {
              type: 'image',
              mimeType: 'image/png',
              data: thumbnail.toString('base64')
            }
          }
        } catch {
          return { entry: { ...entry, vista_previa: 'archivo no disponible' } }
        }
      })
    )
    const next = offset + page.length
    const content = [
      {
        type: 'text',
        text: JSON.stringify({
          total: items.length,
          siguiente_offset: next < items.length ? next : null,
          favoritos: previews.map(({ entry }) => entry)
        })
      }
    ]
    for (const { entry, image } of previews) {
      if (image)
        content.push({ type: 'text', text: 'Sticker ' + entry.numero }, image)
    }
    return { content }
  }
}
