import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import AdmZip from 'adm-zip'
import { exampleCustomTheme } from '@nessie/schemas'
import { readThemeArchive, ThemeArchiveError } from '../src/services/custom-theme-archive.js'

const zip = (path = 'theme.json', data = JSON.stringify(exampleCustomTheme())) => {
  const archive = new AdmZip()
  archive.addFile(path, Buffer.from(data))
  return archive
}
test('valid ZIP reads validated palette and refuses unknown assets', () => {
  assert.equal(readThemeArchive(zip().toBuffer()).manifest.name, 'Example')
  const extra = zip(); extra.addFile('evil.js', Buffer.from('alert(1)'))
  assert.throws(() => readThemeArchive(extra.toBuffer()), ThemeArchiveError)
})
test('path traversal, malformed JSON, damaged archive and decompression bomb are refused', () => {
  const traversal = zip('aaatheme.json').toBuffer()
  for (let offset = traversal.indexOf('aaatheme.json'); offset !== -1; offset = traversal.indexOf('aaatheme.json')) {
    traversal.write('../theme.json', offset)
  }
  assert.throws(() => readThemeArchive(traversal), ThemeArchiveError)
  assert.throws(() => readThemeArchive(zip('theme.json', '{').toBuffer()), /valid UTF-8 JSON/)
  assert.throws(() => readThemeArchive(Buffer.from('not a zip')), /Choose a valid ZIP containing theme.json/)
  assert.throws(() => readThemeArchive(zip('theme.json', ' '.repeat(1024 * 1024)).toBuffer()), ThemeArchiveError)
})
test('duplicate root manifest entries are refused', () => {
  const archive = zip(); archive.addFile('other.json', Buffer.from('{}'))
  const duplicate = archive.toBuffer()
  for (let offset = duplicate.indexOf('other.json'); offset !== -1; offset = duplicate.indexOf('other.json')) {
    duplicate.write('theme.json', offset)
  }
  assert.throws(() => readThemeArchive(duplicate), ThemeArchiveError)
})
test('forged expanded size cannot bypass bounded inflate', () => {
  const bomb = zip('theme.json', ' '.repeat(1024 * 1024)).toBuffer()
  const central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  const local = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
  bomb.writeUInt32LE(10, central + 24)
  bomb.writeUInt32LE(10, local + 22)
  assert.throws(() => readThemeArchive(bomb), /valid ZIP/)
})


test('delivered Skoda variants decode with white bodies and independent navigation', () => {
  for (const file of ['skoda-auto', 'skoda-dark']) {
    const theme = readThemeArchive(readFileSync(new URL(`../../docs/examples/themes/${file}.zip`, import.meta.url)))
    assert.equal(theme.manifest.colors.main, '#ffffff')
    assert.equal(theme.manifest.appearance, 'light')
    assert.ok(theme.logos?.organization && theme.logos.team)
    if (file === 'skoda-dark') {
      assert.equal(theme.manifest.navigation?.appearance, 'dark')
      assert.equal(theme.manifest.navigation?.colors.rail, '#00271d')
      assert.equal(theme.manifest.navigation?.colors.sb, '#0e3a2f')
    } else assert.equal(theme.manifest.navigation, undefined)
  }
})
