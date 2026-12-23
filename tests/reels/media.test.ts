import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { path as ffmpeg } from '@seankit/ffmpeg'
import { path as ffprobe } from '@seankit/ffprobe'
import { cutReference, inspect, normalize, render } from '../../server/reels/media.ts'
import { maxReelBytes, type ReelDraft, type ReelEdit } from '../../shared/reels.ts'

const run = promisify(execFile)
const make = (...args: string[]) => run(ffmpeg!, ['-loglevel', 'error', '-nostdin', ...args])
const visual = (color: string) => ['-f', 'lavfi', '-i', 'color=c=' + color + ':s=320x180:r=30']
const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000']

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'reel-media-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return (name: string) => join(dir, name)
}

async function streams(path: string) {
  const { stdout } = await run(ffprobe!, [
    '-v',
    'error',
    '-show_entries',
    'format_tags=title:stream_tags=handler_name:stream=codec_name,width,height,r_frame_rate',
    '-of',
    'json',
    path,
  ])
  return JSON.parse(stdout)
}

async function sample(path: string, seconds: number, crop: string) {
  const { stdout } = await run(
    ffmpeg!,
    [
      '-v',
      'error',
      '-ss',
      String(seconds),
      '-i',
      path,
      '-frames:v',
      '1',
      '-vf',
      'crop=' + crop,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ],
    { encoding: 'buffer', maxBuffer: 3_000_000 },
  )
  assert.ok(stdout.length)
  return stdout
}

test('검사는 실제 형식, 길이, 크기 제한을 적용하며 재생 목록과 잘못된 입력을 거부한다', async (t) => {
  const path = await workspace(t)
  const rejected = (path: string) => assert.rejects(inspect(path, 'video'), { status: 400 })
  await writeFile(
    path('playlist.mp4'),
    '#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\nhttps://invalid.example/x.ts\n',
  )
  await rejected(path('playlist.mp4'))
  await writeFile(path('file.mp4'), '')
  await rejected(path('file.mp4'))
  await truncate(path('file.mp4'), maxReelBytes + 1)
  await assert.rejects(inspect(path('file.mp4'), 'video'), { status: 413 })
  await make(...tone, '-t', '0.8', path('sound.wav'))
  await rejected(path('sound.wav'))
  await make(...visual('blue'), '-t', '0.3', path('short.mp4'))
  await rejected(path('short.mp4'))
  await make(...visual('blue'), '-vf', 'fps=1', '-t', '181', path('long.mp4'))
  await rejected(path('long.mp4'))
})

test('MOV와 WAV를 변환하고 참고용 영상에는 선택한 구간만 소리와 메타데이터 없이 담는다', async (t) => {
  const path = await workspace(t)
  await make(
    ...visual('red'),
    ...visual('blue'),
    ...tone,
    '-filter_complex',
    '[0:v]trim=duration=1[r];[1:v]trim=duration=3[b];[r][b]concat=n=2:v=1:a=0[v]',
    '-map',
    '[v]',
    '-map',
    '2:a',
    '-t',
    '4',
    '-metadata',
    'title=private title',
    '-metadata:s:v',
    'handler_name=private video',
    '-c:v',
    'mpeg4',
    '-c:a',
    'pcm_s16le',
    path('source.mov'),
  )
  const info = await normalize(path('source.mov'), path('video.mp4'), 'video')
  assert.deepEqual(info, { width: 320, height: 180, hasAudio: true, durationMs: 4000 })
  const mp4 = await streams(path('video.mp4'))
  assert.deepEqual(
    mp4.streams.map((s: { codec_name: string }) => s.codec_name),
    ['h264', 'aac'],
  )
  assert.equal(mp4.format?.tags?.title, undefined)
  await make(...tone, '-t', '1', path('source.wav'))
  const track = await normalize(path('source.wav'), path('music.m4a'), 'music')
  assert.equal(track.hasAudio, true)
  assert.equal(track.width, 0)
  assert.equal((await streams(path('music.m4a'))).streams[0].codec_name, 'aac')
  const draft: ReelDraft = {
    mode: 'motion',
    engine: 'fal',
    mediaId: 'video',
    faceId: 'face',
    bodyId: 'body',
    appearance: '',
    prompt: '',
    preserve: [],
    startMs: 1000,
    endMs: 4000,
  }
  await cutReference(path('video.mp4'), path('reference.mp4'), draft)
  assert.deepEqual(await inspect(path('reference.mp4'), 'video'), {
    durationMs: 3000,
    width: 1280,
    height: 720,
    hasAudio: false,
  })
  assert.notEqual((await streams(path('reference.mp4'))).streams[0].tags?.handler_name, 'private video')
  assert.ok((await sample(path('reference.mp4'), 0, '2:2:0:0'))[2] > 200)
})

test('세로 MP4는 순서대로 장면을 붙이고 캡션 시간과 위치, 음소거와 반복 음악을 반영한다', async (t) => {
  const path = await workspace(t)
  await make(...visual('red'), ...tone, '-t', '2', path('red.mp4'))
  await make(...visual('blue'), '-t', '2', path('blue.mp4'))
  await make(...tone, '-t', '0.6', path('music.m4a'))
  const input = async (name: string) => ({
    path: path(name),
    info: await inspect(path(name), name.endsWith('.m4a') ? 'music' : 'video'),
  })
  const files = new Map([
    ['red', await input('red.mp4')],
    ['blue', await input('blue.mp4')],
    ['song', await input('music.m4a')],
  ])
  const edit: ReelEdit = {
    shots: [
      { mediaId: 'blue', startMs: 0, endMs: 1000 },
      { mediaId: 'red', startMs: 200, endMs: 1200 },
    ],
    fit: 'contain',
    keepAudio: true,
    musicId: 'song',
    musicVolume: 0.5,
    captions: [{ startMs: 300, endMs: 800, text: '가나다 <한글> & 100% ,"\' : [1];', position: 'bottom' }],
  }
  const result = path('final.mp4')
  const info = await render(edit, files, result)
  assert.deepEqual(info, { width: 1080, height: 1920, hasAudio: true, durationMs: 2000 })
  const mp4 = await streams(result)
  assert.equal(mp4.streams[0].r_frame_rate, '30/1')
  assert.equal(mp4.streams[0].codec_name, 'h264')
  assert.equal(mp4.streams[1].codec_name, 'aac')
  assert.ok((await sample(result, 0.2, '2:2:500:960'))[2] > 200)
  assert.ok((await sample(result, 1.5, '2:2:500:960'))[0] > 200)
  const bottom = '1080:500:0:1420'
  for (const seconds of [0.1, 1.2]) assert.ok((await sample(result, seconds, bottom)).every((x) => x < 10))
  assert.ok((await sample(result, 0.5, bottom)).some((x) => x > 220))
  const mute = path('mute.mp4')
  const muted = await render(
    { ...edit, fit: 'cover', shots: edit.shots.slice(1), keepAudio: false, musicId: undefined, captions: [] },
    files,
    mute,
  )
  assert.equal(muted.hasAudio, false)
  assert.ok((await sample(mute, 0.1, '2:2:0:0'))[0] > 200)
  const songOnly = path('song-only.mp4')
  await render({ ...edit, keepAudio: false, captions: [] }, files, songOnly)
  const audio = await run(
    ffmpeg!,
    ['-v', 'error', '-ss', '1.7', '-i', songOnly, '-t', '0.2', '-f', 's16le', '-'],
    { encoding: 'buffer' },
  )
  assert.ok(audio.stdout.some((x) => x > 0))
})

test('소리가 먼저 끝나도 마지막 장면을 이어 붙이고 한글 자막을 여덟 개 넣을 수 있다', async (t) => {
  const path = await workspace(t)
  await make(...visual('red'), ...tone, '-t', '2', '-af', 'atrim=duration=0.75', path('short-audio.mp4'))
  const video = path('video.mp4')
  const info = await normalize(path('short-audio.mp4'), video, 'video')
  const files = new Map([['clip', { path: video, info }]])
  const edit: ReelEdit = {
    shots: Array(8).fill({ mediaId: 'clip', startMs: 1500, endMs: 2000 }),
    keepAudio: true,
    fit: 'cover',
    musicVolume: 1,
    captions: Array.from({ length: 8 }, (_, i) => ({
      text: '한글안녕하세요문구'.repeat(10),
      position: i % 2 ? 'top' : 'center',
      startMs: i * 500,
      endMs: (i + 1) * 500,
    })),
  }
  const final = await render(edit, files, path('final.mp4'))
  assert.equal(final.hasAudio, true)
  assert.equal(final.durationMs, 4000)
})

test('501ms 장면 8개를 이어도 마지막 전환은 3.5초 프레임이다', async (t) => {
  const path = await workspace(t)
  const files = new Map()
  for (const color of ['red', 'blue']) {
    const file = path(color + '.mp4')
    await make(...visual(color), ...tone, '-t', '1', file)
    files.set(color, { path: file, info: await inspect(file, 'video') })
  }
  for (const keepAudio of [false, true]) {
    const out = path('timeline-' + keepAudio + '.mp4')
    const shots = Array.from({ length: 8 }, (_, i) => ({
      mediaId: i === 7 ? 'blue' : 'red',
      startMs: 0,
      endMs: 501,
    }))
    const info = await render({ shots, fit: 'cover', keepAudio, musicVolume: 0, captions: [] }, files, out)
    assert.equal(info.hasAudio, keepAudio)
    assert.ok((await sample(out, 3.45, '2:2:500:960'))[0] > 200)
    assert.ok((await sample(out, 3.6, '2:2:500:960'))[2] > 200, 'blue frame after cut')
    assert.equal(info.durationMs, 4000)
  }
})
