import assert from 'node:assert/strict'
import test from 'node:test'

import { downloadUrl, footerColumns, navItems } from '../src/home/content'
import { choicesFor, heroPlan } from '../src/pages/download/choices'
import { megabytes } from '../src/pages/download/format'
import { fileFor, parseManifest, type DownloadSlot } from '../src/pages/download/manifest'
import { detectIntelMac, detectPlatform } from '../src/pages/download/platform'
import { pages } from '../src/pages/registry'
import { englishCopy } from './support/catalogs'

// The download page offers a file only when the published manifest lists it,
// and leads with the one for the visitor's own computer. These hold the three
// decisions behind that: which computer this is, what the manifest may say,
// and what the top of the page does about it.

const origin = 'https://downloads.nessie.works'
const sha = 'a'.repeat(64)
const file = (product: string, slot: DownloadSlot | null, name: string, url = `${origin}/${product}/1.0.0/${name}`) => ({
  name, publishedAt: '2026-11-07T00:49:44Z', sha256: sha, size: 26_088_464, slot, url, version: '1.0.0',
})
const manifestOf = (desktop: unknown[], computer: unknown[] = []) => {
  const parsed = parseManifest({
    products: { computer: { downloads: computer, releases: [] }, desktop: { downloads: desktop, releases: [] } },
    schema: 1,
    updatedAt: '2026-11-12T12:00:00Z',
  }, origin)
  assert.ok(parsed)
  return parsed
}
const windows = file('desktop', 'windows-x64', 'Nessie-Windows-Setup.exe')
const macArm = file('desktop', 'mac-arm64', 'Nessie-macOS-Apple-Silicon.dmg')
const macIntel = file('desktop', 'mac-x64', 'Nessie-macOS-Intel.dmg')
const today = manifestOf([windows])
const everything = manifestOf([macArm, macIntel, windows, file('desktop', 'linux-x64-appimage', 'Nessie-Linux.AppImage')])

test('the page is a page of the site, linked from the top menu and from the footer on every page', () => {
  const page = pages.find((entry) => entry.path === downloadUrl)
  assert.ok(page)
  assert.equal(page.copy(englishCopy).title, 'Download Nessie')
  assert.ok(navItems.some((item) => item.href === downloadUrl && item.menu === 'none'))
  assert.ok(footerColumns.some((column) => column.links.some((link) => link.href === downloadUrl)))
  assert.equal(englishCopy('common').nav.download, 'Download')
  assert.equal(englishCopy('common').footer.product.download, 'Download')
})

test('a visitor is recognised by the computer they are on', () => {
  const agents = {
    android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
    linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
  }
  assert.equal(detectPlatform({ platform: 'Win32', userAgent: agents.windows }), 'windows')
  assert.equal(detectPlatform({ maxTouchPoints: 0, platform: 'MacIntel', userAgent: agents.mac }), 'mac')
  assert.equal(detectPlatform({ platform: 'Linux x86_64', userAgent: agents.linux }), 'linux')
  assert.equal(detectPlatform({ platform: 'Linux armv81', userAgent: agents.android }), 'android')
  assert.equal(detectPlatform({ platform: 'iPhone', userAgent: agents.iphone }), 'ios')
  // An iPad asking for desktop sites sends a Mac's user agent; its touch screen gives it away.
  assert.equal(detectPlatform({ maxTouchPoints: 5, platform: 'MacIntel', userAgent: agents.mac }), 'ios')
  assert.equal(detectPlatform({ userAgentData: { platform: 'macOS' } }), 'mac')
  assert.equal(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (PlayStation; PlayStation 5/2.26)' }), 'other')
})

test('a Mac is Intel only when the browser says so', async () => {
  const hints = (architecture: string) => ({ userAgentData: { getHighEntropyValues: async () => ({ architecture }) } })
  assert.equal(await detectIntelMac(hints('x86')), true)
  assert.equal(await detectIntelMac(hints('arm')), false)
  assert.equal(await detectIntelMac({}), false)
  assert.equal(await detectIntelMac({ userAgentData: { getHighEntropyValues: () => Promise.reject(new Error('denied')) } }), false)
})

test('the manifest is followed only to Nessie’s own bucket and Nessie Computer’s public releases', () => {
  const computer = 'https://github.com/UnlikeOtherAI/nessie-computer/releases/download/executor-v1.1.0/Nessie-Computer-Windows-x64.msi'
  const manifest = manifestOf(
    [windows, file('desktop', 'mac-arm64', 'Nessie.dmg', 'https://example.com/Nessie.dmg'), { ...macIntel, slot: 'toaster-x64' }],
    [file('computer', 'windows-x64', 'Nessie-Computer-Windows-x64.msi', computer),
      file('computer', 'mac-arm64', 'Nessie-Computer.dmg', 'https://github.com/someone-else/nessie-computer/releases/download/v1/x.dmg')],
  )
  assert.deepEqual(manifest.desktop?.downloads.map((entry) => entry.name), ['Nessie-Windows-Setup.exe'])
  assert.deepEqual(manifest.computer?.downloads.map((entry) => entry.url), [computer])
  assert.equal(fileFor(manifest, 'desktop', 'mac-arm64'), null)
})

test('anything that is not a manifest is no manifest at all', () => {
  for (const value of [null, 'releases', [], {}, { products: {}, schema: 2 }, { schema: 1 }]) {
    assert.equal(parseManifest(value, origin), null)
  }
  // A product the page does not know, and a file with no checksum, are left out rather than drawn.
  const products = { desktop: { downloads: [{ ...windows, sha256: 7 }] }, toaster: {} }
  const partial = parseManifest({ products, schema: 1 }, origin)
  assert.deepEqual(partial, { desktop: { downloads: [], releases: [] } })
})

test('a visitor whose app is published is offered it, with the other builds beside it', () => {
  const plan = heroPlan(today, 'windows')
  assert.equal(plan.kind, 'download')
  assert.deepEqual(plan.kind === 'download' && [plan.platform, plan.file.name, plan.chip, plan.others],
    ['windows', windows.name, null, []])

  const mac = heroPlan(everything, 'mac')
  assert.equal(mac.kind === 'download' && mac.file.name, macArm.name)
  assert.equal(mac.kind === 'download' && mac.chip, 'appleSilicon')
  // The Mac's other processor first, then the other platforms.
  assert.deepEqual(mac.others.map((other) => [other.platform, other.chip]), [['mac', 'intel'], ['windows', null], ['linux', null]])
})

test('an Intel Mac leads with the Intel build', () => {
  const plan = heroPlan(everything, 'mac', true)
  assert.equal(plan.kind === 'download' && plan.file.name, macIntel.name)
  assert.equal(plan.kind === 'download' && plan.chip, 'intel')
  assert.deepEqual(plan.others[0] && [plan.others[0].platform, plan.others[0].chip], ['mac', 'appleSilicon'])
  assert.deepEqual(choicesFor(everything, 'desktop', 'mac', true).map((choice) => choice.label), ['intel', 'appleSilicon'])
})

test('a device with nothing to install is sent to Nessie in the browser, and never to a missing file', () => {
  const mac = heroPlan(today, 'mac')
  assert.deepEqual([mac.kind, mac.kind === 'browser' && mac.reason], ['browser', 'notYet'])
  assert.deepEqual(mac.others.map((other) => other.platform), ['windows'])

  const linux = heroPlan(today, 'linux')
  assert.deepEqual([linux.kind, linux.kind === 'browser' && linux.reason], ['browser', 'linux'])

  // A phone is offered no installer: a Windows setup file is no use on it.
  for (const phone of ['ios', 'android'] as const) {
    assert.deepEqual(heroPlan(everything, phone), { kind: 'browser', others: [], reason: 'phone' })
  }
})

test('a device the page cannot name is shown every app, none in front', () => {
  const plan = heroPlan(everything, 'other')
  assert.equal(plan.kind, 'all')
  assert.deepEqual(plan.others.map((other) => other.platform), ['mac', 'windows', 'linux'])
  assert.deepEqual(heroPlan(manifestOf([]), null), { kind: 'all', others: [] })
})

test('Nessie Computer on Linux offers its packages by name', () => {
  const computer = (name: string) => `https://github.com/UnlikeOtherAI/nessie-computer/releases/download/executor-v1.1.0/${name}`
  const manifest = manifestOf([], [
    file('computer', 'linux-x64-deb', 'nessie-executor_1.1.0_amd64.deb', computer('nessie-executor_1.1.0_amd64.deb')),
    file('computer', 'linux-x64-rpm', 'nessie-executor_1.1.0_x86_64.rpm', computer('nessie-executor_1.1.0_x86_64.rpm')),
  ])
  assert.deepEqual(choicesFor(manifest, 'computer', 'linux').map((choice) => choice.label), ['.deb', '.rpm'])
  assert.deepEqual(choicesFor(manifest, 'computer', 'windows'), [])
})

test('a size is whole megabytes in the reader’s own number format', () => {
  assert.equal(megabytes(26_088_464, 'en-GB'), '26 MB')
  assert.equal(megabytes(400_000, 'en-GB'), '1 MB')
})
