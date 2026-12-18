import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { createServer } from 'node:http'
import { mkdirSync } from 'node:fs'
import express from 'express'
import { createApp } from './app'
const dataDir = resolve(process.env.NODELOOM_DATA || homedir() + '/Library/Application Support/Nodeloom')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const app = createApp(dataDir)
const server = createServer(app)
const port = Number(process.env.PORT ?? 4173)
if (process.argv.includes('--dev')) {
  const vite = await import('vite')
  const dev = await vite.createServer({ server: { middlewareMode: true, ws: { server } } })
  app.use(dev.middlewares)
} else app.use(express.static(resolve('dist')))
server.listen(port, '127.0.0.1', () => console.log('Nodeloom  http://127.0.0.1:' + port))
