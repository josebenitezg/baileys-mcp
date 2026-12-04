import { homedir } from 'node:os'
import { join } from 'node:path'

export const dataDir =
  process.env.BAILEYS_DATA_DIR || join(homedir(), '.local/share/baileys-mcp')
export const socketPath = join(dataDir, 'service.sock')
export const pairingPage = join(dataDir, 'vincular.html')
export const qrPath = join(dataDir, 'qr.png')
