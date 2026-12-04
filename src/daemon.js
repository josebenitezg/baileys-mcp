import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execute } from './actions.js'
import { dataDir, socketPath } from './paths.js'
import { Session } from './session.js'

process.umask(0o077)
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
chmodSync(dataDir, 0o700)
// Kernel-released lock prevents parallel Codex processes from owning the same WhatsApp session.
const lock = new DatabaseSync(join(dataDir, 'service-lock.sqlite'))
try {
  lock.exec('BEGIN EXCLUSIVE')
} catch (err) {
  if (err.errcode === 5) process.exit(0)
  throw err
}
rmSync(socketPath, { force: true })
const session = new Session()
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  try {
    if (request.method === 'GET' && request.url === '/ready')
      return response.end('true')
    if (request.method !== 'POST' || request.url !== '/action') {
      response.writeHead(404)
      return response.end()
    }
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > 16 * 1024 * 1024)
        throw new Error(
          'Los argumentos superan 16 MiB. Para medios grandes usá una ruta local.'
        )
      chunks.push(chunk)
    }
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    response.end(JSON.stringify(await execute(session, input)))
  } catch (err) {
    response.end(
      JSON.stringify({
        isError: true,
        content: [{ type: 'text', text: err.message }]
      })
    )
  }
})
server.listen(socketPath)
