import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const serverPath = fileURLToPath(new URL('../src/mcp.js', import.meta.url))
const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
export function installClaudeDesktop(configPath, command) {
  let config = {}
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (
    !isObject(config) ||
    ('mcpServers' in config && !isObject(config.mcpServers))
  ) {
    throw new Error(
      'La configuración de Claude Desktop debe ser un objeto JSON con mcpServers de tipo objeto.'
    )
  }

  config.mcpServers ??= {}
  const previous = config.mcpServers.whatsapp
  if (
    previous !== undefined &&
    (!isObject(previous) ||
      !Array.isArray(previous.args) ||
      previous.args.length !== 1 ||
      previous.args[0] !== serverPath)
  ) {
    throw new Error(
      'Claude Desktop ya tiene otra entrada whatsapp. Revisala en ' + configPath
    )
  }
  const entry = { ...previous, command, args: [serverPath] }
  if (JSON.stringify(previous) !== JSON.stringify(entry)) {
    config.mcpServers.whatsapp = entry
    mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 })
    const temporary = configPath + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600
      })
      renameSync(temporary, configPath)
    } finally {
      rmSync(temporary, { force: true })
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'darwin') {
    throw new Error('Este instalador de Claude Desktop requiere macOS.')
  }
  const configPath = join(
    homedir(),
    'Library/Application Support/Claude/claude_desktop_config.json'
  )
  installClaudeDesktop(configPath, process.argv[2] || process.execPath)
  console.log('WhatsApp configurado en ' + configPath)
  console.log(
    'Si Claude Desktop estaba abierto, cerralo con ⌘Q y volvé a abrirlo.'
  )
}
