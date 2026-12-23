import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyProfile,
  defaultDraft,
  editError,
  firstShot,
  freshEdit,
  nextCaption,
  pickPhoto,
  removeShot,
  requestDraft,
  reuseDraft,
} from '../../src/reels/draft.ts'
import { validRange, type ReelMedia } from '../../shared/reels.ts'

const video: ReelMedia = {
  id: 'a',
  kind: 'video',
  created: 1,
  name: 'clip.mp4',
  durationMs: 150000,
  width: 1920,
  height: 1080,
  hasAudio: true,
}

test('profile traits persist for its own photos only', () => {
  const profile = { id: 'p', name: 'P', assetIds: ['a', 'b', 'c'], appearance: 'fixed' }
  const selected = applyProfile({ ...defaultDraft(), prompt: 'walk' }, profile)
  assert.deepEqual([selected.faceId, selected.bodyId], ['a', 'b'])
  const other = pickPhoto(selected, 'faceId', 'd', profile)
  assert.equal(other.appearance, 'fixed')
  const updated = pickPhoto(other, 'bodyId', 'd', profile)
  assert.equal(updated.appearance, '')
  assert.equal(updated.prompt, 'walk')
  assert.equal(profile.appearance, 'fixed')
  assert.equal(pickPhoto({ ...other, appearance: 'edited' }, 'bodyId', 'd', profile).appearance, 'edited')
  assert.equal(applyProfile(defaultDraft(), { ...profile, assetIds: ['c'] }).bodyId, 'c')
})

test('clearing or moving the start preserves the duration and disables invalid requests', () => {
  const form = { ...defaultDraft(), durationMs: 8000, startMs: NaN }
  assert.equal(validRange(requestDraft(form), video.durationMs, form.mode), false)
  for (const startMs of [1000, 2345]) {
    const request = requestDraft({ ...form, startMs })
    assert.equal(request.endMs, startMs + 8000)
    assert.ok(validRange(request, video.durationMs, request.mode))
    assert.equal('durationMs' in request, false)
    assert.equal('profileId' in request, false)
  }
  const cleared = requestDraft({ ...form, startMs: 0, durationMs: NaN })
  assert.equal(validRange(cleared, video.durationMs, cleared.mode), false)
})

test('reusing settings recovers matching profile traits and leaves manual descriptions alone', () => {
  const profile = { id: 'p', name: 'P', assetIds: ['a', 'b'], appearance: 'fixed' }
  const selected = applyProfile({ ...defaultDraft(), startMs: 1000, durationMs: 8000 }, profile)
  const request = requestDraft(selected)
  const restored = reuseDraft(request, [profile])
  assert.deepEqual(restored, selected)
  const partial = pickPhoto(restored, 'faceId', 'd', profile)
  assert.equal(partial.appearance, 'fixed')
  assert.deepEqual(reuseDraft(requestDraft(partial), [profile]), partial)
  const replaced = pickPhoto(partial, 'bodyId', 'e', profile)
  assert.equal(replaced.appearance, '')
  assert.equal(replaced.profileId, '')
  const edited = reuseDraft({ ...request, appearance: 'manual' }, [profile])
  assert.equal(edited.profileId, '')
  assert.equal(pickPhoto(edited, 'bodyId', 'e').appearance, 'manual')
  assert.equal(reuseDraft(request, [{ ...profile, assetIds: ['c'] }]).profileId, '')
  assert.equal(reuseDraft(request, [profile, { ...profile, id: 'q' }]).profileId, '')
})

test('removing a clip keeps the selected clip or selects its nearest neighbor', () => {
  const shots = ['a', 'b', 'c'].map((mediaId) => ({ ...firstShot(video), mediaId }))
  const withoutFirst = removeShot(shots, 2, 0)
  assert.equal(withoutFirst.shots[withoutFirst.current], shots[2])
  const withoutLast = removeShot(shots, 0, 2)
  assert.equal(withoutLast.shots[withoutLast.current], shots[0])
  assert.equal(removeShot(shots, 2, 2).current, 1)
  assert.equal(removeShot(shots, 1, 1).current, 1)
  assert.deepEqual(removeShot([shots[0]], 0, 0), { shots: [], current: 0 })
})

test('editor keeps the chosen shot in bounds and rejects incomplete or overlapping captions', () => {
  const edit = freshEdit()
  assert.ok(editError(edit, [video]))
  const shot = firstShot(video)
  assert.equal(shot.endMs, 90000)
  const complete = { ...edit, shots: [shot] }
  assert.equal(editError(complete, [video]), '')
  assert.ok(editError({ ...complete, shots: [shot, shot] }, [video]))
  assert.ok(editError({ ...complete, shots: [{ ...shot, startMs: NaN }] }, [video]))
  const caption = nextCaption([], 3000)!
  assert.ok(editError({ ...complete, captions: [caption] }, [video]))
  const valid = { ...caption, text: '첫 장면', endMs: 2900 }
  const tail = nextCaption([valid], 3000)!
  assert.equal(tail.startMs, 2900)
  assert.equal(tail.endMs, 3000)
  assert.equal(nextCaption([valid], 2999), undefined)
  assert.ok(editError({ ...complete, captions: [valid, valid] }, [video]))
  assert.equal(editError({ ...complete, captions: [valid, { ...tail, text: '둘째' }] }, [video]), '')
  assert.ok(editError({ ...complete, captions: [{ ...valid, endMs: NaN }] }, [video]))
})
