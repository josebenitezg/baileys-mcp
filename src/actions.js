import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BufferJSON } from 'baileys'
import { outgoingImage, readAttachment } from './media.js'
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
  buscar_chats: 'Busca chats sincronizados por nombre o ID. consulta opcional.',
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
    texto: z.string().max(65536).optional(),
    id: z.string().optional(),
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

export async function execute(session, input) {
  const { accion, chat, consulta, metodo, id, texto } = inputSchema.parse(input)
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
  const original = id ? store.raw({ remoteJid: jid, id }) : undefined
  if (id && !original)
    throw new Error('Ese ID de mensaje no figura en el chat sincronizado.')
  if (accion === 'enviar_texto' || accion === 'enviar_imagen') {
    const body =
      accion === 'enviar_imagen'
        ? await outgoingImage(required(input.archivo, 'archivo'), texto)
        : { text: required(texto, 'texto') }
    const sent = await socket.sendMessage(
      jid,
      body,
      original ? { quoted: original } : {}
    )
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
