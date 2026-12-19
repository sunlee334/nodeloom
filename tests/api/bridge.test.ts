import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { chatGPT } from '../../server/subscription.ts'
import { connectionFile } from '../../shared/chatgpt.ts'

const models = [
  { id: 'gpt-test', label: 'Test', isDefault: true, vision: true, defaultEffort: 'low', efforts: ['low'] },
]

async function setup(t: TestContext) {
  const ticketDir = await mkdtemp(join(tmpdir(), 'nodeloom-bridge-'))
  const oldDir = process.env.NODELOOM_CHATGPT_DIR
  const oldHost = process.env.NODELOOM_CHATGPT_HOST
  process.env.NODELOOM_CHATGPT_DIR = ticketDir
  t.after(async () => {
    if (oldDir === undefined) delete process.env.NODELOOM_CHATGPT_DIR
    else process.env.NODELOOM_CHATGPT_DIR = oldDir
    if (oldHost === undefined) delete process.env.NODELOOM_CHATGPT_HOST
    else process.env.NODELOOM_CHATGPT_HOST = oldHost
    await rm(ticketDir, { recursive: true, force: true })
  })

  const calls: Request[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(new Request(url, init))
    return Response.json(models)
  })
  async function restart() {
    const token = randomUUID()
    await writeFile(join(ticketDir, connectionFile), JSON.stringify({ port: 44173, token }), { mode: 0o600 })
    return token
  }
  return { calls, restart, data: join(ticketDir, 'separate-project') }
}

test('the Docker service stays selected when disconnected and picks up a new ticket after restart', async (t) => {
  const { calls, restart, data } = await setup(t)
  process.env.NODELOOM_CHATGPT_HOST = 'chatgpt'
  const client = chatGPT(data)
  const status = await client.catalog()
  assert.deepEqual(status.models, [])
  assert.match(status.error ?? '', /Docker/)
  assert.deepEqual(status, { connection: 'docker', models: [], error: status.error })
  assert.equal(calls.length, 0)

  for (let i = 0; i < 2; i++) {
    const token = await restart()
    assert.deepEqual(await client.catalog(), { connection: 'docker', models })
    assert.equal(calls[i].url, 'http://chatgpt:44173/models')
    assert.equal(calls[i].headers.get('Authorization'), 'Bearer ' + token)
    assert.equal(calls[i].redirect, 'error')
  }
})

test('a migrated workspace can use the Mac helper, and arbitrary destinations never receive a ticket', async (t) => {
  const { calls, restart, data } = await setup(t)
  await restart()
  process.env.NODELOOM_CHATGPT_HOST = 'host.docker.internal'
  assert.deepEqual(await chatGPT(data).catalog(), { models })
  assert.equal(calls[0].url, 'http://host.docker.internal:44173/models')
  process.env.NODELOOM_CHATGPT_HOST = 'chatgpt.invalid'
  assert.deepEqual(await chatGPT(data).catalog(), { models })
  assert.equal(calls[1].url, 'http://127.0.0.1:44173/models')
})
