// Build the artifacts referenced by the GitHub install buttons.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clients, repo, version, terminalCommand } from '../docs/clients.js'

if (!process.argv[2]) throw new Error('Indicá el directorio de salida.')
const output = resolve(process.argv[2])
const tmp = mkdtempSync(join(tmpdir(), 'baileys-launchers-'))
try {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const [packed] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', output], {
      cwd: root,
      encoding: 'utf8'
    })
  )
  if (packed.version !== version)
    throw new Error('Actualizá la versión de los botones para esta release.')
  copyFileSync(join(output, packed.filename), join(tmp, 'server.tgz'))
  copyFileSync(join(root, 'scripts/claude-extension.sh'), join(tmp, 'run.sh'))
  const manifest = {
    manifest_version: '0.3',
    name: 'baileys-whatsapp',
    display_name: 'Baileys MCP para WhatsApp',
    version,
    description: 'Usá WhatsApp desde Claude con tu sesión local.',
    author: { name: 'Jose Benitez' },
    homepage: repo,
    compatibility: { platforms: ['darwin', 'linux'] },
    server: {
      type: 'binary',
      entry_point: 'run.sh',
      mcp_config: { command: '/bin/sh', args: ['${__dirname}/run.sh'] }
    },
    tools: [
      {
        name: 'whatsapp',
        description: 'Interactúa con tu cuenta de WhatsApp mediante Baileys.'
      }
    ]
  }
  writeFileSync(join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2))
  execFileSync(
    'zip',
    [
      '-qX',
      join(output, 'Baileys-WhatsApp.mcpb'),
      'manifest.json',
      'run.sh',
      'server.tgz'
    ],
    { cwd: tmp }
  )
  for (const [id, { launcher }] of Object.entries(clients)) {
    if (!launcher) continue
    const name = 'Instalar-' + id + '.command'
    const executable = launcher.split(' ')[0]
    const body = [
      '#!/bin/sh',
      'umask 077',
      'setup_dir="$HOME/.local/share/baileys-mcp/setup"',
      'mkdir -p "$setup_dir" && cd "$setup_dir" || exit 1',
      'if ! command -v ' + executable + ' >/dev/null 2>&1; then',
      '  echo "Primero instalá ' +
        clients[id].name +
        ' y comprobá que el comando ' +
        executable +
        ' funcione en tu terminal."',
      '  read -r _',
      '  exit 1',
      'fi',
      'exec ' + terminalCommand(id),
      ''
    ].join('\n')
    writeFileSync(join(tmp, name), body, { mode: 0o755 })
    execFileSync(
      'zip',
      ['-qjX', join(output, 'Instalar-' + id + '.zip'), name],
      { cwd: tmp }
    )
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
