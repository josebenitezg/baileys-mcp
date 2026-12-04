import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { installClaudeDesktop } from '../scripts/install-claude-desktop.js'

test('Desktop conserva preferencias, otros servidores y variables al actualizar Node', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baileys-claude-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'Claude', 'config.json')
  installClaudeDesktop(file, '/node')
  const config = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(config.mcpServers.whatsapp.command, '/node')
  assert.ok(isAbsolute(config.mcpServers.whatsapp.args[0]))
  config.preferences = { theme: 'dark' }
  config.mcpServers.otro = { command: 'otro' }
  config.mcpServers.whatsapp.env = { BAILEYS_DATA_DIR: '/sesion' }
  writeFileSync(file, JSON.stringify(config))
  installClaudeDesktop(file, '/nuevo/node')
  config.mcpServers.whatsapp.command = '/nuevo/node'
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), config)
  const ino = statSync(file).ino
  installClaudeDesktop(file, '/nuevo/node')
  assert.equal(statSync(file).ino, ino)
})

test('Desktop conserva el archivo original ante JSON dañado o conflicto de nombre', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baileys-claude-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'config.json')
  for (const original of [
    '{',
    '{"mcpServers":[]}',
    '{"mcpServers":{"whatsapp":{"command":"otro"}}}'
  ]) {
    writeFileSync(file, original)
    assert.throws(() => installClaudeDesktop(file, '/node'))
    assert.equal(readFileSync(file, 'utf8'), original)
  }
})
