import assert from 'node:assert/strict'
import { opensInSettings } from './settings.mjs'

export async function checkProfile({ page, tap, form, visible, notice, base, fixtures }) {
  fixtures.access.archive = true
  const id = '10101010-5555-4000-8000-010101010101'
  const root = '/api/v1/comms/voice/telephone/'
  const attempts = []
  const uploads = []
  const profile = { phone: { number: '+442079460123', pendingNumber: null, visibility: 'private', verifiedAt: null } }
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(root.length)
    const reply = data => route.fulfill({ json: { data } })
    if (path === 'profile' && request.method() === 'GET') return reply({ ...profile, canVerify: true })
    if (path === 'calls') return route.fulfill({ json: { calls: [] } })
    if (path === 'profile/verify') {
      attempts.push(request.postDataJSON())
      if (attempts.length === 1) return route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Invalid request.' } } })
      profile.phone.verifiedAt = '2026-12-01T09:00:00Z'
      return reply(profile)
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } })
  })
  await page.route('**/api/auth/me/avatar/uoa', route => {
    uploads.push({ method: route.request().method(), body: route.request().postDataBuffer() })
    return route.fulfill({ json: { data: { ok: true } } })
  })
  const signature = '**/api/v1/comms/email-signature'
  await page.route(signature, route => route.fulfill({ json: { data: {
    canManage: true, template: { design: null, bodyMarkdown: '', updatedAt: null, applyToAll: false },
    coverage: { signing: 0, addresses: 0 }, fields: [],
  } } }))
  await page.route(signature + '/catalog', route => route.fulfill({ json: { data: {
    signatureId: null, canManageOrganization: true, canManageTeam: true, canChoose: true, templates: [], images: [],
  } } }))
  await page.route('**/api/v1/identity/statuses', route => route.fulfill({ json: { data: [] } }))
  await page.goto(base + '/admin/personal/profile#telephoneChallenge=' + id)
  await visible('verify')
  await page.waitForFunction(() => !location.hash && window.probe.path === '/admin/personal/profile')
  assert.equal(await page.evaluate(() => window.probe.screen.items.find(i => i.id === 'code').kind), 'secret')
  await form('verify', { code: 'short' })
  await page.waitForFunction(() => window.probe.screen.items.find(i => i.id === 'code')?.error)
  assert.deepEqual(attempts, [])
  await form('verify', { code: '161803' })
  await visible('number-error')
  assert.deepEqual(attempts, [{ challengeId: id, code: '161803' }])
  const presented = await page.evaluate(() => JSON.stringify(window.probe))
  assert.equal(presented.includes(id), false)
  assert.equal(presented.includes('161803'), false)
  await form('verify', { code: '271828' })
  await page.waitForFunction(() => window.probe.screen.items.some(i => i.id === 'current-number' && i.meta === 'Verified')
    && !window.probe.screen.items.some(i => i.id === 'code'))
  await visible('manage')
  await tap('personal')
  await notice('address')
  await notice('zone')
  await tap('exit-panel')
  await tap('statuses')
  await notice('new')
  await tap('exit-panel')
  await tap('photo')
  await tap('remove-photo')
  await notice('prompt')
  await tap('cancel')
  await form('photo-picker', { picked: true })
  await tap('edit-photo')
  const attempt = await page.waitForFunction(() =>
    window.probe.screen.sheet.items.find(item => item.id === 'photo-picker')?.selected)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.height = 64
    canvas.width = 128
    canvas.getContext('2d').fillRect(0, 0, 64, 64)
    const data = canvas.toDataURL().split(',')[1]
    return { name: 'photo.png', type: 'image/png', data, size: atob(data).length }
  })
  await form('photo-picker', { attempt: 'stale', ...image })
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items.some(i => i.id === 'crop')), false)
  await form('photo-picker', { attempt: await attempt.jsonValue(), ...image })
  await notice('crop')
  await tap('zoom', '150')
  await notice('vertical')
  await tap('horizontal', '75')
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(item => item.id === 'horizontal')?.selected === '75')
  assert.deepEqual(uploads, [])
  await tap('save-photo')
  await notice('edit-photo')
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].method, 'PUT')
  const body = uploads[0].body
  const start = body.indexOf(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  assert.ok(start >= 0)
  assert.equal(body.readUInt32BE(start + 16), 512)
  assert.equal(body.readUInt32BE(start + 20), 512)
  await opensInSettings({ page, base }, 'profile')
}
