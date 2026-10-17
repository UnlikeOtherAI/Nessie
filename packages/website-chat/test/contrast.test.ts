import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  parseHex,
  relativeLuminance,
  TEXT_ON_DARK_ACCENT,
  TEXT_ON_LIGHT_ACCENT,
  textOnAccent,
  withAlpha,
} from '../src/widget/contrast.js'

describe('the contrast rule', () => {
  it('reads #rrggbb and refuses anything else', () => {
    assert.deepEqual(parseHex('#0266fa'), { r: 2, g: 102, b: 250 })
    assert.throws(() => parseHex('#fff'))
    assert.throws(() => parseHex('blue'))
  })

  it('measures relative luminance as WCAG does', () => {
    assert.equal(relativeLuminance('#000000'), 0)
    assert.equal(relativeLuminance('#ffffff'), 1)
    assert.ok(Math.abs(relativeLuminance('#808080') - 0.2159) < 0.001)
  })

  it('keeps white on a dark accent and flips to near-black on a light one', () => {
    assert.equal(textOnAccent('#0266fa'), TEXT_ON_DARK_ACCENT)
    assert.equal(textOnAccent('#0b172a'), TEXT_ON_DARK_ACCENT)
    assert.equal(textOnAccent('#d92d20'), TEXT_ON_DARK_ACCENT)
    assert.equal(textOnAccent('#ffd400'), TEXT_ON_LIGHT_ACCENT, 'yellow')
    assert.equal(textOnAccent('#7fe0c0'), TEXT_ON_LIGHT_ACCENT, 'mint')
    assert.equal(textOnAccent('#ffffff'), TEXT_ON_LIGHT_ACCENT)
  })

  it('writes the accent at an opacity for the focus ring', () => {
    assert.equal(withAlpha('#0266fa', 0.35), 'rgba(2, 102, 250, 0.35)')
  })
})
