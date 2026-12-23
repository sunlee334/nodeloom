import assert from 'node:assert/strict'
import test from 'node:test'
import type { ReelEdit } from '../../shared/reels.ts'
import { api } from '../../src/api.ts'
import { reels } from '../../src/reels/api.ts'

test('only readable workspace responses advance the revision used for the next write', async (t) => {
  const canvas = { id: 'c', project: 'p', name: 'test', nodes: [], edges: [] }
  const body = { canvases: [canvas], active: canvas.id, templates: [] }
  const workspace = { ...body, cursor: 7 }
  const writes: RequestInit[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(url, '/api/workspace')
    if (!init?.method) return Response.json(null, { headers: { 'X-Workspace-Revision': 'a' } })
    writes.push(init)
    if (writes.length === 1) return new Response('?', { headers: { 'X-Workspace-Revision': 'b' } })
    return Response.json({ error: '저장 충돌' }, { status: 409 })
  })
  assert.equal(await api.get(), null)
  await assert.rejects(api.save(workspace), /로컬 서버 응답을 읽을 수 없습니다/)
  await assert.rejects(api.save(workspace), { status: 409, message: '저장 충돌' })
  for (const write of writes) {
    const headers = new Headers(write.headers)
    assert.equal(headers.get('X-Workspace-Revision'), 'a')
    assert.equal(headers.get('X-Workspace-Cursor'), '7')
    assert.equal(headers.get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(String(write.body)), body)
  }
})

test('Reels preserves cancellation and form boundaries and rejects unreadable responses', async (t) => {
  const { signal } = new AbortController()
  const edit: ReelEdit = { shots: [], fit: 'contain', keepAudio: true, musicVolume: 1, captions: [] }
  const file = new File(['clip'], 'clip.mp4')
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.signal, signal)
    if (url === '/api/reels') return Response.json(null)
    if (url === '/api/reels/media') {
      assert.equal(init.method, 'POST')
      assert.ok(init.body instanceof FormData)
      assert.equal(init.body.get('file'), file)
      assert.equal(init.body.get('kind'), 'video')
      assert.equal(new Headers(init.headers).has('Content-Type'), false)
      return Response.json({ error: '영상 길이와 선택 구간을 확인하세요.' }, { status: 400 })
    }
    assert.equal(url, '/api/reels/export')
    assert.equal(init.method, 'POST')
    assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(String(init.body)), edit)
    return new Response('?', { status: 503 })
  })
  await assert.rejects(reels.catalog(signal), /릴스 스튜디오 응답을 확인할 수 없습니다/)
  await assert.rejects(reels.upload('video', file, signal), /영상 길이와 선택 구간을 확인하세요/)
  await assert.rejects(reels.render(edit, signal), /릴스 스튜디오 응답을 확인할 수 없습니다/)
})
