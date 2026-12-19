import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { connectionFile } from '../shared/chatgpt.ts'
import { bridge } from './service.ts'
import * as codex from './codex.ts'

const dir = resolve(
  process.env.NODELOOM_CHATGPT_DIR ||
    process.env.NODELOOM_DATA ||
    join(homedir(), 'Library/Application Support/Nodeloom'),
)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const file = join(dir, connectionFile)
const token = randomUUID()
const port = 44173
const address = process.env.NODELOOM_CHATGPT_BIND === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1'
const server = bridge(token, codex).listen(port, address, () => {
  const temp = file + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify({ port, token }), { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
  console.log(`Nodeloom · ChatGPT 연결 프로그램 실행 중 (${address}:${port})`)
  const stop = () => {
    rmSync(file, { force: true })
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
})
server.on('error', () => {
  console.error('ChatGPT 연결 프로그램을 시작하지 못했습니다. 44173 포트가 사용 중인지 확인하세요.')
  process.exitCode = 1
})
