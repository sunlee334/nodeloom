import assert from 'node:assert/strict'
import test from 'node:test'
import { language, setLanguage } from '../../shared/i18n.ts'
import { defaultGuideIds, guideCatalog } from '../../src/character/catalog.ts'

test('all original shots, comparisons, verification and body guides have distinct IDs and framing', () => {
  const catalog = guideCatalog()
  const singles = new Set(
    'F00 N00 S00 S01 S02 L90 L45 L20 R20 R45 R90 UP DN GL GR CS SM CL TK OH H00 E00 E20 E45 E90 B00 BL45 BR45 V01 V02 V03 V04 WL BL J01 J02 J03'.split(
      ' ',
    ),
  )
  const sheets = { A: 6, B: 8, C: 16, D: 8, E: 5, F: 14, G: 12, H: 3, I: 8, J: 12, M: 20 }
  const ids = catalog.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of singles) assert.equal(catalog.find((item) => item.id === id)?.ratio, '2:3', id)
  for (const [prefix, last] of Object.entries(sheets)) {
    for (let i = prefix === 'J' ? 4 : 1; i <= last; i++) {
      const id = prefix + String(i).padStart(2, '0')
      assert.equal(catalog.find((item) => item.id === id)?.ratio, '3:2', id)
    }
  }
  assert.deepEqual(defaultGuideIds, ['F00', 'L45', 'B00', 'J01', 'J02', 'J03'])
})

test('switching language relocalizes every group, title and prompt without changing selections', () => {
  const initial = language()
  Object.defineProperty(globalThis, 'document', { value: { documentElement: {} }, configurable: true })
  try {
    setLanguage('ko')
    const ko = guideCatalog()
    setLanguage('en')
    const en = guideCatalog()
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
    }
    assert.match(ko.find((item) => item.id === 'J05')!.text, /불투명한/)
    assert.match(en.find((item) => item.id === 'J05')!.text, /opaque/)
  } finally {
    setLanguage(initial)
    Reflect.deleteProperty(globalThis, 'document')
  }
})
