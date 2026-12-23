import { execFileSync } from 'node:child_process'
import { path as ffmpeg } from '@seankit/ffmpeg'

export function sampleVideo() {
  return execFileSync(ffmpeg!, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=180x320:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '4',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ])
}

export function sampleMusic() {
  return execFileSync(ffmpeg!, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:duration=1',
    '-f',
    'mp3',
    'pipe:1',
  ])
}
