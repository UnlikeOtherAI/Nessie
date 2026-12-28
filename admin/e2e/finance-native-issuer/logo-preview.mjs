import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

/** No logo provider or upload. The view-only issuer already has this synthetic PNG. */
export async function prepareLogoPreview(page) {
  const attachmentId = '66666666-6666-4666-8666-666666666666'
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    canvas.getContext('2d').fillRect(0, 0, 32, 32)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const bytes = Buffer.from(data, 'base64')
  await page.addInitScript(logo => { window.__issuerPreviewLogo = logo }, {
    attachmentId, mimeType: 'image/png', width: 32, height: 32, byteLength: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })
  const requests = []
  const held = Promise.withResolvers()
  await page.route('**/api/v1/finance/native/issuer/logo**', async route => {
    const request = route.request()
    requests.push([request.method(), new URL(request.url()).pathname])
    if (requests.length === 1) {
      await held.promise
      return route.fulfill({ status: 503, body: '' })
    }
    return route.fulfill({ contentType: 'image/png', body: requests.length === 2 ? Buffer.from('bad image') : bytes })
  })
  return async take => {
    const absent = page.getByText('No logo uploaded', { exact: true })
    const meta = page.getByText(/32 × 32 px/)
    const error = page.getByText(/Nessie couldn’t load the logo preview/)
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    try {
      await page.getByRole('status', { name: 'Loading logo…' }).waitFor()
      await meta.waitFor()
      assert.equal(await absent.count(), 0)
    } finally { held.resolve() }
    for (const [index, reason] of ['unavailable', 'corrupt'].entries()) {
      await error.waitFor()
      assert.equal(requests.length, index + 1)
      assert.equal(await absent.count(), 0)
      assert.equal(await page.getByText(/Logo upload failed/).count(), 0)
      assert.ok(await meta.isVisible())
      for (const name of ['Replace logo', 'Remove logo'])
        assert.ok(await page.getByRole('button', { name, exact: true }).isDisabled())
      await take('logo-' + reason)
      await retry.click()
    }
    const logos = page.getByRole('img', { name: 'Company invoice logo', exact: true })
    await logos.nth(1).waitFor()
    await logos.evaluateAll(nodes => Promise.all(nodes.map(node => node.decode())))
    assert.deepEqual(await logos.evaluateAll(nodes => nodes.map(node => node.naturalWidth)), [32, 32])
    assert.equal(await error.count(), 0)
    assert.deepEqual(requests, Array(3).fill(['GET', '/api/v1/finance/native/issuer/logo/' + attachmentId]))
    assert.equal(await page.evaluate(() => window.__issuerFixture.writes.length), 0)
    await take('logo-recovered')
  }
}
