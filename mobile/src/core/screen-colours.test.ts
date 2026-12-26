import assert from 'node:assert/strict'
import test from 'node:test'
import { screenColours } from './theme/screen-colours'

test('a screen keeps its content and accent colours in light and dark, whatever the sidebar wears', () => {
  const navigation = {
    list: '#263349', ink: '#fff3e8', muted: '#cfc9de', rail: '#182736', railInk: '#fbe8ca',
    accent: '#9da6ea', onAccent: '#17182a', selection: '#273748',
  }
  const themes = [
    { surface: '#fffaf0', text: '#242121', textMuted: '#665c55', contentAccent: '#ffb853', contentOnAccent: '#291800',
      controlSurface: '#f5efdf', divider: '#dfd5c5', link: '#784500', contentSelection: '#ffe9bf' },
    { surface: '#241f2a', text: '#f5edf4', textMuted: '#c7b7c5', contentAccent: '#d4b1ed', contentOnAccent: '#261639',
      controlSurface: '#2c2433', divider: '#494050', link: '#ebccff', contentSelection: '#422f50' },
  ]
  for (const input of themes) {
    const theme = screenColours({ ...navigation, ...input })
    assert.equal(theme.surface, input.surface)
    assert.equal(theme.ink, input.text)
    assert.equal(theme.muted, input.textMuted)
    assert.equal(theme.rail, navigation.rail)
    assert.equal(theme.railInk, navigation.railInk)
    assert.equal(theme.accent, input.contentAccent)
    assert.equal(theme.onAccent, input.contentOnAccent)
    assert.equal(theme.selection, input.contentSelection)
    for (const role of ['controlSurface', 'divider', 'link'] as const) {
      assert.equal(theme[role], input[role])
    }
  }
  const fallback = screenColours({})
  assert.equal(fallback.accent, fallback.ink)
  assert.equal(fallback.onAccent, fallback.surface)
  assert.equal(screenColours({ link: '#0b5cff' }).danger, '')
})

test('a bar is ruled off like the page only when it has the page\'s colour', () => {
  const page = { surface: '#ffffff', text: '#111317', divider: '#e3e5e8' }
  assert.equal(screenColours({ ...page, rail: '#ffffff' }).railDivider, '#e3e5e8')
  assert.equal(screenColours(page).railDivider, '#e3e5e8')
  assert.equal(screenColours({ ...page, rail: '#182736' }).railDivider, '')
})
