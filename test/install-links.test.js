import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  appLink,
  clients,
  server,
  setupPrompt,
  version
} from '../docs/clients.js'
import metadata from '../package.json' with { type: 'json' }

test('el README ofrece cada destino y los instaladores usan la versión del servidor', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.equal(version, metadata.version)
  for (const id of Object.keys(clients))
    assert.ok(readme.includes('?cliente=' + id))
  for (const id of ['codex', 'claude', 'claude-code', 'chatgpt']) {
    const url = new URL(appLink(id))
    assert.equal(
      url.searchParams.get('q') ?? url.searchParams.get('prompt'),
      setupPrompt(id)
    )
  }
  for (const id of ['cursor', 'grok']) {
    const url = new URL(appLink(id))
    assert.equal(url.searchParams.get('name'), 'whatsapp')
    assert.deepEqual(JSON.parse(atob(url.searchParams.get('config'))), server)
  }
  assert.deepEqual(
    JSON.parse(decodeURIComponent(new URL(appLink('vscode')).search.slice(1))),
    { name: 'whatsapp', type: 'stdio', ...server }
  )
})
