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

export async function outgoingImage(path, caption) {
  if (!isAbsolute(path) || !(await stat(path)).isFile())
    throw new Error('Indicá la ruta absoluta de una imagen local.')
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
