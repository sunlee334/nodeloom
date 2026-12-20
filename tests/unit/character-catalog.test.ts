import assert from 'node:assert/strict'
import test from 'node:test'
import { language, setLanguage } from '../../shared/i18n.ts'
import { bodyGuideIds, defaultGuideIds, guideCatalog } from '../../src/character/catalog.ts'
import { guideTopics } from '../../src/character/topics.ts'

test('all original shots, comparisons, verification and body guides have distinct IDs and framing', () => {
  const catalog = guideCatalog()
  const singles = new Set(
    'F00 N00 S00 S01 S02 L90 L45 L20 R20 R45 R90 UP DN GL GR CS SM CL TK OH H00 E00 E20 E45 E90 B00 BL45 BR45 V01 V02 V03 V04 WL BL J01 J02 J03 K01 K02 K03 K04 K05 K06 K07 K08 K09'.split(
      ' ',
    ),
  )
  const sheets = { A: 6, B: 8, C: 16, D: 8, E: 5, F: 14, G: 12, H: 3, I: 8, J: 12, M: 20 }
  const ids = catalog.map((item) => item.id)
  assert.equal(ids.length, 167)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of singles) assert.equal(catalog.find((item) => item.id === id)?.ratio, '2:3', id)
  for (const id of 'A00 J00 J01C J02C J03C J04C J05C J07C J09C J10C J12C K10'.split(' ')) {
    assert.equal(catalog.find((item) => item.id === id)?.ratio, '3:2', id)
  }
  for (const [prefix, last] of Object.entries(sheets)) {
    for (let i = prefix === 'J' ? 4 : 1; i <= last; i++) {
      const id = prefix + String(i).padStart(2, '0')
      assert.equal(catalog.find((item) => item.id === id)?.ratio, '3:2', id)
    }
  }
  assert.deepEqual(defaultGuideIds, ['F00', 'L45', 'B00', 'J01', 'J02', 'J03'])
  assert.deepEqual(bodyGuideIds, 'J01 J02 J03 J04 J05 J06 J07 J08 J09 J10 J11 J12'.split(' '))
})

test('each topic offers six distinct existing guides for the same subject', () => {
  const topics = guideTopics()
  const codes = new Set(guideCatalog().map((item) => item.id))
  assert.equal(topics.length, 25)
  assert.equal(new Set(topics.flatMap((topic) => topic.ids)).size, 150)
  for (const [i, topic] of topics.entries()) {
    assert.equal(topic.id, String(i + 1).padStart(2, '0'))
    assert.equal(topic.ids.length, 6, topic.title)
    for (const id of topic.ids) assert.ok(codes.has(id), id)
  }
  assert.deepEqual(topics[0].ids, ['F00', 'N00', 'S00', 'A00', 'A01', 'A03'])
  assert.deepEqual(topics[19].ids, ['K04', 'K10', 'J06', 'J08', 'J09', 'J09C'])
})

test('switching language relocalizes every group, title and prompt without changing selections', () => {
  const initial = language()
  Object.defineProperty(globalThis, 'document', { value: { documentElement: {} }, configurable: true })
  try {
    setLanguage('ko')
    const ko = guideCatalog()
    const koTopics = guideTopics()
    setLanguage('en')
    const en = guideCatalog()
    const enTopics = guideTopics()
    for (const [index, topic] of koTopics.entries()) {
      assert.equal(enTopics[index].id, topic.id)
      assert.deepEqual(enTopics[index].ids, topic.ids)
      for (const key of ['title', 'hint'] as const) {
        assert.match(topic[key], /[가-힣]/, topic.id)
        assert.match(enTopics[index][key], /[a-zA-Z]/, topic.id)
        assert.doesNotMatch(enTopics[index][key], /[가-힣]/, topic.id)
      }
    }
    for (const [index, item] of ko.entries()) {
      assert.equal(en[index].id, item.id)
      assert.equal(en[index].ratio, item.ratio)
      for (const key of ['title', 'group', 'text'] as const) {
        assert.match(item[key], /[가-힣]/, item.id)
        assert.match(en[index][key], /[a-zA-Z]/, item.id)
        assert.doesNotMatch(en[index][key], /[가-힣]/, item.id)
      }
    }
    for (const catalog of [ko, en]) {
      assert.equal(new Set(catalog.map((item) => item.text)).size, catalog.length)
      for (const shot of catalog.filter((item) => item.id.startsWith('K'))) {
        assert.match(shot.text, /사진 한 장|single realistic photograph/, shot.id)
        assert.doesNotMatch(shot.text, /나란히 배치|side by side/, shot.id)
      }
      const measurements = catalog.find((item) => item.id === 'J00')!.text
      assert.match(measurements, /인심|inseam/)
      assert.match(measurements, /아웃심|outseam/)
      assert.match(measurements, /배꼽|navel/)
      assert.doesNotMatch(measurements, /\d+\s*(?:cm|㎝|%)/i)
    }
    assert.match(ko.find((item) => item.id === 'J05')!.text, /불투명한/)
    assert.match(en.find((item) => item.id === 'J05')!.text, /opaque/)
  } finally {
    setLanguage(initial)
    Reflect.deleteProperty(globalThis, 'document')
  }
})
