import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSource, fetchSource } from '../../src/reels/sources.ts'
import { maxReelBytes } from '../../shared/reels.ts'

test('embed URLs are built only for known platforms and omit tracking parameters', () => {
  for (const [input, expected] of [
    ['www.instagram.com/reel/abc_Z-5/?igsh=tracking', 'https://www.instagram.com/reel/abc_Z-5/embed/'],
    ['youtube.com/shorts/abc_539x-91', 'https://www.youtube-nocookie.com/embed/abc_539x-91'],
    ['youtu.be/abc_539x-91?share=1', 'https://www.youtube-nocookie.com/embed/abc_539x-91'],
    ['www.tiktok.com/@sun/video/123456', 'https://www.tiktok.com/player/v1/123456?autoplay=0'],
    ['vm.tiktok.com/Z234/', ''],
  ]) {
    const source = parseSource('https://' + input)
    assert.equal(source.kind, 'social')
    assert.equal(source.embed || '', expected)
  }
  for (const url of [
    'javascript:alert(1)',
    'http://example.com/a.mp4',
    'https://instagram.com/reel/abc%2Furl',
    'https://host@example.com',
    'https://127.0.0.1/test',
    'https://[::1]/',
  ])
    assert.throws(() => parseSource(url))
  assert.equal(parseSource('https://instagram.com.example.org/reel/foo').kind, 'direct')
})
test('direct video fetch omits credentials and rejects oversized downloads or HTML instead of uploading a page', async (t) => {
  const url = 'https://cdn.example.org/a.mov?auth=only-for-origin'
  const queue = [
    new Response('ok', { headers: { 'Content-Type': 'video/quicktime' } }),
    new Response('page', { headers: { 'Content-Type': 'text/html' } }),
    new Response('big', {
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(maxReelBytes + 1) },
    }),
  ]
  const request = t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(input, url)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    return queue.shift()
  })
  const file = await fetchSource(url)
  assert.equal(file.name, 'a.mov')
  assert.equal(await file.text(), 'ok')
  await assert.rejects(fetchSource(url), /MP4/)
  await assert.rejects(fetchSource(url), /200/)
  await assert.rejects(fetchSource('https://instagram.com/reel/ABC/'))
  assert.equal(request.mock.callCount(), 3)
})

test('Instagram share tokens keep the original link without inventing a reel ID', () => {
  const url = 'https://www.instagram.com/share/reel/v4xYe04/'
  assert.deepEqual(parseSource(url + '?igsh=123'), { kind: 'social', platform: 'Instagram', url })
})
