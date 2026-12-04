import {
  createWriteStream,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { stat } from 'node:fs/promises'
import sharp from 'sharp'
import { fileTypeFromFile } from 'file-type'
import {
  downloadMediaMessage,
  getContentType,
  normalizeMessageContent
} from 'baileys'

const defaults = {
  imageMessage: ['image/jpeg', 'jpg'],
  videoMessage: ['video/mp4', 'mp4'],
  ptvMessage: ['video/mp4', 'mp4'],
  audioMessage: ['audio/ogg', 'ogg'],
  stickerMessage: ['image/webp', 'webp'],
  documentMessage: ['application/octet-stream', 'bin']
}
const extensions = new Map(
  Object.entries({
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'audio/aac': 'aac',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'application/pdf': 'pdf'
  })
)

export async function readAttachment({
  message,
  directory,
  logger,
  socket,
  inline,
  download = downloadMediaMessage
}) {
  const content = normalizeMessageContent(message.message)
  const kind = getContentType(content)
  if (!Object.hasOwn(defaults, kind))
    throw new Error('El mensaje no contiene un adjunto descargable.')
  const media = content[kind]
  const mime = (media.mimetype || defaults[kind][0])
    .split(';')[0]
    .trim()
    .toLowerCase()
  const name = media.fileName ? basename(media.fileName) : undefined
  const originalExtension = name && extname(name).slice(1).toLowerCase()
  const ext =
    extensions.get(mime) ||
    (originalExtension && /^[a-z0-9]{1,10}$/.test(originalExtension)
      ? originalExtension
      : defaults[kind][1])
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, randomUUID() + '.' + ext)
  const stream = await download(
    message,
    'stream',
    {},
    { logger, reuploadRequest: socket.updateMediaMessage }
  )
  try {
    await pipeline(
      stream,
      createWriteStream(path, { flags: 'wx', mode: 0o600 })
    )
  } catch (err) {
    rmSync(path, { force: true })
    throw err
  }
  const bytes = statSync(path).size
  const metadata = {
    archivo: path,
    tipo: kind,
    mime,
    nombre_original: name,
    bytes,
    nota_de_voz: media.ptt || undefined,
    duracion_segundos: media.seconds ?? undefined
  }
  const blocks = [{ type: 'text', text: JSON.stringify(metadata) }]
  if (inline) {
    const type = mime.startsWith('image/')
      ? 'image'
      : mime.startsWith('audio/')
        ? 'audio'
        : null
    if (type && bytes <= 4 * 1024 * 1024) {
      blocks.push({ type, mimeType: mime, data: readFileSync(path, 'base64') })
    } else {
      blocks.push({
        type: 'resource_link',
        name: name || basename(path),
        uri: pathToFileURL(path).href,
        mimeType: mime,
        size: bytes
      })
    }
  }
  return { content: blocks }
}

async function localFile(path) {
  if (!isAbsolute(path))
    throw new Error('Indicá la ruta absoluta de un archivo local.')
  const file = await stat(path)
  if (!file.isFile()) throw new Error('La ruta debe apuntar a un archivo.')
  return file
}

export async function outgoingImage(path, caption) {
  await localFile(path)
  const image = sharp(path)
  const { format } = await image.metadata()
  if (format === 'jpeg' || format === 'png')
    return { image: { url: path }, mimetype: 'image/' + format, caption }
  if (!['webp', 'gif', 'tiff', 'heif', 'svg', 'avif'].includes(format))
    throw new Error('Formato de imagen no compatible.')
  return {
    image: await image.rotate().png().toBuffer(),
    mimetype: 'image/png',
    caption
  }
}

export async function outgoingFile(action, path, { texto, nota_de_voz }) {
  await localFile(path)
  const type = await fileTypeFromFile(path)
  const mime = type?.mime
  const source = { url: path }
  if (action === 'enviar_pdf' && mime === 'application/pdf')
    return {
      document: source,
      mimetype: mime,
      fileName: basename(path),
      caption: texto
    }
  if (action === 'enviar_video' && mime?.startsWith('video/'))
    return {
      video: source,
      mimetype: mime === 'video/x-m4v' ? 'video/mp4' : mime,
      caption: texto
    }
  if (action === 'enviar_audio' && mime?.startsWith('audio/')) {
    if (texto) throw new Error('El mensaje de audio no admite pie de archivo.')
    if (nota_de_voz && type.ext !== 'opus')
      throw new Error('Para una nota de voz usá un archivo Ogg/Opus.')
    return {
      audio: source,
      mimetype: mime === 'audio/x-m4a' ? 'audio/mp4' : mime,
      ptt: nota_de_voz ?? false
    }
  }
  throw new Error('El contenido del archivo no coincide con ' + action + '.')
}

export async function outgoingSticker(path) {
  const file = await localFile(path)
  const image = sharp(path, { animated: true })
  const meta = await image.metadata()
  if (!['png', 'jpeg', 'webp', 'gif'].includes(meta.format))
    throw new Error('Para un sticker usá PNG, JPEG, WebP o GIF.')
  const animated = (meta.pages ?? 1) > 1
  const delay = animated ? meta.delay?.map((ms) => Math.max(ms, 8)) : undefined
  if (animated && (!delay || delay.reduce((sum, ms) => sum + ms, 0) > 10000))
    throw new Error('La animación del sticker puede durar hasta 10 segundos.')
  const limit = (animated ? 500 : 100) * 1024
  const body = {
    mimetype: 'image/webp',
    isAnimated: animated,
    width: 512,
    height: 512
  }
  if (
    meta.format === 'webp' &&
    meta.width === 512 &&
    (meta.pageHeight ?? meta.height) === 512 &&
    file.size <= limit &&
    (!animated || meta.delay.every((ms) => ms >= 8))
  )
    return { ...body, sticker: { url: path } }
  if (!animated) image.autoOrient()
  image.resize(512, 512, { fit: 'contain', background: '#00000000' })
  for (const quality of [80, 55, 30]) {
    const sticker = await image
      .clone()
      .webp({ quality, ...(animated ? { delay, loop: 0 } : {}) })
      .toBuffer()
    if (sticker.length <= limit) return { ...body, sticker }
  }
  throw new Error(
    'El sticker supera el tamaño admitido. Usá una imagen más simple o una animación más corta.'
  )
}
