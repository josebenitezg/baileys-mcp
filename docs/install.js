import {
  appLink,
  clients,
  release,
  server,
  setupPrompt,
  terminalCommand
} from './clients.js'

const get = (id) => document.getElementById(id)
const params = new URLSearchParams(location.search)
const selected = params.get('cliente')
const mac = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2

for (const [id, client] of Object.entries(clients)) {
  const link = document.createElement('a')
  link.textContent = client.name
  link.href = '?cliente=' + id
  if (id === selected) link.setAttribute('aria-current', 'page')
  get('clients').append(link)
}

function copy(button, element) {
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(element.textContent)
      get('status').textContent =
        element.id === 'command'
          ? 'Comando copiado. Pegalo en la terminal de tu computadora.'
          : 'Prompt copiado. Pegalo en tu agente local.'
    } catch {
      element.closest('details').open = true
      element.focus()
      const range = document.createRange()
      range.selectNodeContents(element)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      get('status').textContent =
        'El texto quedó seleccionado. Usá Copiar en tu dispositivo.'
    }
  }
}

if (Object.hasOwn(clients, selected)) {
  const client = clients[selected]
  const link = appLink(selected)
  const command = terminalCommand(selected)
  const zip = release + '/Instalar-' + selected + '.zip'
  const download = get('download')
  get('setup').hidden = false
  get('title').textContent = client.name
  get('note').textContent =
    client.note ||
    (client.native
      ? 'Revisá la configuración en la app y elegí instalar. Después pedile al asistente que consulte el estado de WhatsApp.'
      : 'Revisá y enviá el prompt en una sesión local. El agente instala el servidor y comprueba la conexión.')
  get('prompt').textContent = setupPrompt(selected)
  copy(get('copy-prompt'), get('prompt'))
  if (client.native || selected === 'otro') {
    get('config-details').hidden = false
    get('config').textContent = JSON.stringify(server, null, 2)
  }
  if (command) {
    get('command').textContent = command
    get('command-details').hidden = false
    get('copy-command').hidden = false
    copy(get('copy-command'), get('command'))
    download.href = zip
    get('download-row').hidden = selected === 'gemini' && mac
  }
  if (selected === 'claude') {
    get('bundle').hidden = false
    get('bundle').href = release + '/Baileys-WhatsApp.mcpb'
  }
  const open = get('open')
  if (link || (selected === 'gemini' && mac)) {
    open.href = link || zip
    open.textContent = client.native
      ? 'Instalar en ' + client.name
      : client.app
        ? 'Abrir en ' + client.app
        : 'Descargar lanzador de Gemini'
    open.hidden = false
    // README links request the handoff. Keep a visible link for browsers that require a new click.
    if (params.get('abrir') === '1') open.click()
  } else if (command) {
    get('command-details').open = true
  }
}
