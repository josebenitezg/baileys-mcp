import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BufferJSON } from 'baileys'
import {
  outgoingFile,
  outgoingImage,
  outgoingSticker,
  readAttachment
} from './media.js'
import { z } from 'zod'
import { dataDir } from './paths.js'
import { destination } from './store.js'

const descriptions = {
  ayuda:
    'Catálogo de acciones y métodos Baileys. Con metodo devuelve su firma. Con consulta filtra métodos.',
  estado: 'Estado de la conexión.',
  vincular:
    'Inicia la vinculación y devuelve el QR actual como imagen y página local.',
  buscar_contactos:
    'Busca por nombre, alias, teléfono o ID. consulta opcional.',
  listar_chats:
    'Lista chats recientes con vista previa. solo_no_leidos filtra por estado de WhatsApp. sin_responder muestra chats individuales cuyo último mensaje es entrante.',
  buscar_chats:
    'Busca chats por nombre o ID. Acepta los mismos filtros y paginación que listar_chats.',
  listar_grupos: 'Actualiza los grupos desde WhatsApp y filtra por consulta.',
  leer_mensajes:
    'Lee mensajes sincronizados de un chat, del más reciente al más antiguo.',
  buscar_mensajes:
    'Busca texto con consulta, en todos los chats o solo en chat.',
  obtener_mensaje: 'Obtiene el mensaje Baileys original por chat e id.',
  enviar_texto:
    'Envía texto a chat (número internacional, ID de contacto o de grupo). id opcional para citar.',
  enviar_imagen:
    'Envía una foto local a un contacto o grupo. Requiere chat y archivo (ruta absoluta). texto es el pie de foto e id permite citar.',
  reaccionar:
    'Reacciona al mensaje id en chat con emoji. Para quitar tu reacción enviá emoji vacío.',
  enviar_sticker:
    'Envía archivo WebP o convierte una imagen PNG, JPEG o GIF a sticker. Acepta animación de hasta 10 segundos.',
  listar_stickers_favoritos:
    'Lista tus stickers guardados en Favoritos, del más reciente al más antiguo. Incluye miniaturas numeradas (6 por defecto, hasta 8 por página). Acepta limite, offset y vista_previa=false.',
  enviar_sticker_favorito:
    'Envía un favorito a chat. Usá el id_favorito correspondiente al número de la galería que vio el usuario. id opcional para citar un mensaje.',
  enviar_audio:
    'Envía archivo de audio local a chat. nota_de_voz opcional para Ogg/Opus.',
  enviar_video:
    'Envía archivo de video local a chat con texto opcional como pie.',
  enviar_pdf:
    'Envía archivo PDF local a chat con su nombre original y texto opcional.',
  crear_encuesta:
    'Envía una encuesta a chat. texto es la pregunta, opciones contiene entre 2 y 12 respuestas. multiple permite elegir varias.',
  fijar_chat: 'Fija chat. Con activar=false lo desfija.',
  archivar_chat: 'Archiva chat. Con activar=false lo desarchiva.',
  silenciar_chat:
    'Silencia chat por duracion (8h, 7d o siempre). Con activar=false reactiva las notificaciones.',
  marcar_chat_leido:
    'Marca chat como leído. Con activar=false lo marca como no leído.',
  leer_adjunto:
    'Entrega al cliente MCP el adjunto original por chat e id. Incluye contenido MCP para imágenes y audio de hasta 4 MiB. Otros tamaños y formatos incluyen el archivo local.',
  descargar_adjunto:
    'Descarga el adjunto de chat e id a un archivo privado local.',
  api: 'Llama a un método del socket Baileys con metodo y argumentos posicionales. Consultar ayuda para su firma.'
}
export const inputSchema = z
  .object({
    accion: z.enum(Object.keys(descriptions)),
    consulta: z.string().max(1024).optional(),
    chat: z.string().optional(),
    archivo: z.string().optional(),
    id_favorito: z.string().min(1).max(100).optional(),
    vista_previa: z.boolean().optional(),
    texto: z.string().max(65536).optional(),
    id: z.string().min(1).optional(),
    emoji: z.string().max(64).optional(),
    opciones: z
      .array(z.string().trim().min(1).max(100))
      .min(2)
      .max(12)
      .optional(),
    multiple: z.boolean().optional(),
    activar: z.boolean().optional(),
    duracion: z.enum(['8h', '7d', 'siempre']).optional(),
    nota_de_voz: z.boolean().optional(),
    solo_no_leidos: z.boolean().optional(),
    sin_responder: z.boolean().optional(),
    limite: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().nonnegative().optional(),
    metodo: z.string().optional(),
    argumentos: z.array(z.unknown()).max(256).optional()
  })
  .strict()

// Read the socket's public declarations so additions in the installed version are discoverable.
const declarations = readFileSync(
  new URL('./Socket/index.d.ts', import.meta.resolve('baileys')),
  'utf8'
)
const signatures = new Map()
for (const match of declarations.matchAll(
  /^    (\w+): ((?:<[^>\n]+>)?\([\s\S]*?)(?=^    \w+:|^};)/gm
)) {
  const signature = match[2]
    .trim()
    .replace(/import\("[^"]+"\)\./g, '')
    .replace(/\s+/g, ' ')
  signatures.set(match[1], signature)
}
// Callback and class arguments require a native JS caller.
for (const name of [
  'registerSocketEndHandler',
  'waitForConnectionUpdate',
  'onUnexpectedError',
  'executeUSyncQuery'
])
  signatures.delete(name)

const json = (value) => ({
  content: [{ type: 'text', text: JSON.stringify(value, BufferJSON.replacer) }]
})
function required(value, field) {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Falta el campo ' + field)
  return value
}

async function messageBody(action, input, original, favorites) {
  switch (action) {
    case 'enviar_texto':
      return { text: required(input.texto, 'texto') }
    case 'enviar_imagen':
      return outgoingImage(required(input.archivo, 'archivo'), input.texto)
    case 'enviar_sticker':
      return outgoingSticker(required(input.archivo, 'archivo'))
    case 'enviar_sticker_favorito':
      return favorites.forSending(required(input.id_favorito, 'id_favorito'))
    case 'enviar_audio':
    case 'enviar_video':
    case 'enviar_pdf':
      return outgoingFile(action, required(input.archivo, 'archivo'), input)
    case 'crear_encuesta': {
      const name = required(input.texto, 'texto').trim()
      if (name.length > 255)
        throw new Error(
          'La pregunta de la encuesta admite hasta 255 caracteres.'
        )
      const values = input.opciones
      if (
        !values ||
        new Set(values.map((v) => v.normalize('NFC').toLowerCase())).size !==
          values.length
      )
        throw new Error('Indicá entre 2 y 12 opciones distintas.')
      return { poll: { name, values, selectableCount: input.multiple ? 0 : 1 } }
    }
    case 'reaccionar':
      required(input.id, 'id')
      if (
        input.emoji !== '' &&
        !/^(?:\p{RGI_Emoji}|\p{Extended_Pictographic})$/v.test(
          input.emoji ?? ''
        )
      )
        throw new Error(
          'Indicá un único emoji o una cadena vacía para quitar la reacción.'
        )
      return { react: { key: original.key, text: input.emoji } }
  }
}

async function modifyChat(
  socket,
  store,
  jid,
  { accion, activar = true, duracion = '8h' }
) {
  const requestedAt = Date.now()
  let modification
  if (accion === 'fijar_chat') modification = { pin: activar }
  else if (accion === 'silenciar_chat') {
    const until =
      duracion === 'siempre'
        ? -1
        : Date.now() + (duracion === '7d' ? 168 : 8) * 3600000
    modification = { mute: activar ? until : null }
  } else {
    const last = store.latestMessage(jid)
    if (!last)
      throw new Error(
        'Necesito un mensaje sincronizado de ese chat para actualizarlo.'
      )
    jid = last.key.remoteJid
    const lastMessages = [
      { key: last.key, messageTimestamp: last.messageTimestamp }
    ]
    modification =
      accion === 'archivar_chat'
        ? { archive: activar, lastMessages }
        : { markRead: activar, lastMessages }
  }
  await socket.chatModify(modification, jid)
  if (accion === 'marcar_chat_leido')
    store.setReadState(jid, activar ? 0 : -1, requestedAt)
  return json({ jid, accion, activar })
}

export async function execute(session, input) {
  input = inputSchema.parse(input)
  const { accion, chat, consulta, metodo, id } = input
  if (accion === 'ayuda') {
    if (metodo)
      return json({
        metodo,
        firma: signatures.get(metodo) || 'Método no disponible'
      })
    const methods = [...signatures.keys()]
      .filter((m) => m.toLowerCase().includes((consulta || '').toLowerCase()))
      .sort()
    return json({
      acciones: descriptions,
      metodos: methods,
      binarios: 'Usá {type:"Buffer",data:"BASE64"} en argumentos.',
      ejemplo: {
        accion: 'api',
        metodo: 'sendMessage',
        argumentos: [
          'ID_DEL_GRUPO@g.us',
          {
            poll: {
              name: '¿Qué día?',
              values: ['Lunes', 'Martes'],
              selectableCount: 1
            }
          }
        ]
      }
    })
  }
  if (accion === 'estado') return json(session.status())
  if (accion === 'vincular') return session.pair()
  if (accion === 'api' && !signatures.has(metodo))
    throw new Error('Método desconocido. Consultá ayuda.')
  if (accion === 'api' && metodo === 'requestPairingCode' && !session.socket)
    session.connect()
  const socket = session.socket
  if (
    (!socket || session.state !== 'conectado') &&
    !(socket && metodo === 'requestPairingCode' && accion === 'api')
  )
    throw new Error(
      'WhatsApp está ' + session.state + '. Usá vincular o estado.'
    )
  const store = session.store
  if (accion === 'listar_stickers_favoritos') return session.favorites.list(input)
  if (accion === 'api') {
    if (!Object.hasOwn(socket, metodo) || typeof socket[metodo] !== 'function')
      throw new Error('Método no disponible en este socket.')
    const args = JSON.parse(
      JSON.stringify(input.argumentos || []),
      BufferJSON.reviver
    )
    const result = await socket[metodo](...args)
    if (metodo === 'sendMessage' && result) store.message(result)
    return json(result ?? { ok: true })
  }
  if (accion === 'listar_grupos') {
    const groups = Object.values(await socket.groupFetchAllParticipating())
    // Use live membership, including when a previously cached group was left.
    store.ingest({ 'groups.upsert': groups })
    const term = (consulta || '').toLocaleLowerCase()
    const matches = groups
      .map((g) => ({ jid: g.id, nombre: g.subject }))
      .filter(
        (g) =>
          (g.nombre || '').toLocaleLowerCase().includes(term) ||
          g.jid.includes(term)
      )
      .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''))
    const offset = input.offset || 0
    return json(matches.slice(offset, offset + (input.limite || 30)))
  }
  if (
    [
      'listar_chats',
      'leer_mensajes',
      'buscar_contactos',
      'buscar_chats',
      'buscar_mensajes'
    ].includes(accion)
  ) {
    if (accion === 'leer_mensajes') required(chat, 'chat')
    if (accion === 'buscar_mensajes') required(consulta, 'consulta')
    return json(store.search(accion, input))
  }
  const jid = destination(required(chat, 'chat'))
  if (
    [
      'fijar_chat',
      'silenciar_chat',
      'archivar_chat',
      'marcar_chat_leido'
    ].includes(accion)
  )
    return modifyChat(socket, store, jid, input)
  const original = id ? store.raw({ remoteJid: jid, id }) : undefined
  if (id && !original)
    throw new Error('Ese ID de mensaje no figura en el chat sincronizado.')
  const body = await messageBody(accion, input, original, session.favorites)
  if (body) {
    const options =
      original && accion !== 'reaccionar' ? { quoted: original } : {}
    const sent = await socket.sendMessage(jid, body, options)
    if (!sent?.key?.id)
      throw new Error(
        'WhatsApp no devolvió un ID de envío. Revisá el chat antes de reintentar.'
      )
    store.message(sent)
    return json({ jid: sent.key.remoteJid, id: sent.key.id })
  }
  required(id, 'id')
  if (accion === 'obtener_mensaje') return json(original)
  return readAttachment({
    message: original,
    directory: join(dataDir, 'adjuntos'),
    logger: session.logger,
    socket,
    inline: accion === 'leer_adjunto'
  })
}
