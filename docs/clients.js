export const repo = 'https://github.com/josebenitezg/baileys-mcp'
export const version = '1.3.0'
export const release = repo + '/releases/download/v' + version
export const archive = release + '/whatsapp-local-mcp-' + version + '.tgz'
export const server = {
  command: 'npx',
  args: ['--yes', '--package=' + archive, 'baileys-whatsapp-mcp']
}

const connect =
  'Comprobá que aparece la herramienta whatsapp y pedile estado. Si falta vincular el teléfono, pedile vincular y mostrame el QR en mi computadora.'
const local =
  'Hacelo en mi computadora con Node.js 24 o posterior y npm. Si ya tengo este MCP, reutilizalo. Si hay otra entrada llamada whatsapp, avisame antes de reemplazarla.'
const cliCommand = {
  codex: 'codex mcp add whatsapp -- npx',
  'claude-code':
    'claude mcp add --transport stdio --scope user whatsapp -- npx',
  gemini: 'gemini mcp add --scope user --transport stdio whatsapp npx',
  grok: 'grok mcp add --scope user whatsapp -- npx'
}

export const clients = {
  codex: { name: 'Codex', launcher: 'codex', app: 'Codex' },
  claude: {
    name: 'Claude Desktop',
    app: 'Claude Code',
    note: 'Abrí el prompt en Claude Code para configurar Claude Desktop en tu Mac. Si usás Claude Desktop sin Code, descargá la extensión y elegila en Ajustes → Extensiones → Instalar extensión.'
  },
  'claude-code': {
    name: 'Claude Code',
    launcher: 'claude',
    app: 'Claude Code'
  },
  gemini: {
    name: 'Gemini CLI',
    launcher: 'gemini -i',
    note: 'Con Gemini CLI instalado en tu Mac, descomprimí el ZIP y abrí Instalar-gemini.command. También podés copiar el comando y ejecutarlo en la terminal de macOS o Linux.'
  },
  grok: {
    name: 'Grok Build',
    launcher: 'grok',
    native: true,
    note: 'El botón agrega el servidor en Agents Window. Para Grok en la terminal, usá el comando con el prompt.'
  },
  chatgpt: {
    name: 'ChatGPT web',
    app: 'Codex',
    note: 'Codex prepara el túnel en tu computadora. Necesitás acceso a Secure MCP Tunnel y permisos para agregar el servidor en tu espacio de ChatGPT.'
  },
  cursor: { name: 'Cursor', native: true },
  vscode: { name: 'VS Code', native: true },
  otro: {
    name: 'Otro cliente MCP',
    note: 'Pegá el prompt en un agente con acceso a tu computadora o copiá la configuración stdio a tu cliente.'
  }
}

export function setupPrompt(id) {
  const { name } = clients[id]
  if (id === 'chatgpt') {
    return (
      'Configurá ' +
      repo +
      ' para mi espacio de ChatGPT web usando Secure MCP Tunnel. ' +
      local +
      ' Prepará el MCP local por stdio con npx ' +
      server.args.join(' ') +
      '. Seguí https://developers.openai.com/api/docs/guides/secure-mcp-tunnels. Guiame para asociar el túnel al espacio correcto y para ingresar la clave de ejecución en mi equipo de forma privada. Verificá el túnel y ayudame a agregarlo en ChatGPT como servidor MCP personalizado. ' +
      connect
    )
  }
  const title = id === 'otro' ? 'mi cliente MCP compatible con stdio' : name
  let register =
    'Registrá en mi configuración de usuario un servidor MCP stdio llamado whatsapp con el ejecutable npx y estos argumentos: ' +
    JSON.stringify(server.args) +
    '.'
  if (cliCommand[id]) {
    register =
      'Ejecutá este comando con la ruta absoluta de npx en lugar de npx:\n' +
      cliCommand[id] +
      ' ' +
      server.args.join(' ') +
      '\n'
  } else if (id === 'claude') {
    register +=
      ' En macOS integrá la entrada en ~/Library/Application Support/Claude/claude_desktop_config.json, en mcpServers, con la ruta absoluta de npx. Conservá mis otras entradas y avisame cuándo reabrir Claude Desktop.'
  }
  return (
    'Instalá y configurá ' +
    repo +
    ' para ' +
    title +
    '. ' +
    local +
    ' ' +
    register +
    ' ' +
    connect
  )
}

export function appLink(id) {
  const prompt = encodeURIComponent(setupPrompt(id))
  switch (id) {
    case 'codex':
    case 'chatgpt':
      return 'codex://threads/new?prompt=' + prompt
    case 'claude':
    case 'claude-code':
      return 'claude://code/new?q=' + prompt
    case 'vscode':
      return (
        'vscode:mcp/install?' +
        encodeURIComponent(
          JSON.stringify({ name: 'whatsapp', type: 'stdio', ...server })
        )
      )
    case 'grok':
    case 'cursor':
      return (
        'cursor://anysphere.cursor-deeplink/mcp/install?name=whatsapp&config=' +
        encodeURIComponent(btoa(JSON.stringify(server)))
      )
  }
}

export function terminalCommand(id) {
  const cli = clients[id].launcher
  if (cli) return cli + " '" + setupPrompt(id).replaceAll("'", "'\\''") + "'"
}
