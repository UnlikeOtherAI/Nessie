import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  classifyAdminPathname,
  createAdminMixpanelClient,
  mapPlatformToSurface,
  mapViewportBandToBucket,
  resolveAdminColorTheme,
} from '../src/lib/mixpanel-analytics'
import { attachProductOperationObserver, observeProductOperation } from '../src/lib/product-usage'

describe('admin Mixpanel route classification and helpers', () => {
  test('maps every admin pathname to a static closed enum without leaking IDs, tokens, or queries', () => {
    assert.deepEqual(classifyAdminPathname('/'), { page: 'channels', section: 'channels' })
    assert.deepEqual(classifyAdminPathname('/channels'), { page: 'channels', section: 'channels' })
    assert.deepEqual(classifyAdminPathname('/channels/new'), { page: 'channel_compose', section: 'channels' })
    assert.deepEqual(
      classifyAdminPathname('/channels/ch_secret_123/threads/th_456?message=hello&secret=1'),
      { page: 'channel_detail', section: 'channels' },
    )
    assert.deepEqual(classifyAdminPathname('/threads?scope=unread'), { page: 'channel_threads', section: 'channels' })
    assert.deepEqual(classifyAdminPathname('/unread-messages'), { page: 'unread_messages', section: 'channels' })
    assert.deepEqual(classifyAdminPathname('/comms/customer_999'), { page: 'client_detail', section: 'clients' })
    assert.deepEqual(classifyAdminPathname('/mail/inbox/msg_secret'), { page: 'mail', section: 'clients' })
    assert.deepEqual(classifyAdminPathname('/calendar/events/evt_42'), { page: 'calendar', section: 'clients' })
    assert.deepEqual(classifyAdminPathname('/projects/acme-payroll/board'), { page: 'project_board', section: 'projects' })
    assert.deepEqual(
      classifyAdminPathname('/projects/acme-payroll/docs/spaces/sp_1/items/secret-plan'),
      { page: 'documents', section: 'documents' },
    )
    assert.deepEqual(
      classifyAdminPathname('/projects/acme-payroll/dashboards/dash_99/designer'),
      { page: 'dashboards', section: 'projects' },
    )
    assert.deepEqual(
      classifyAdminPathname('/projects/security/proj_1/findings/finding_2'),
      { page: 'project_security', section: 'projects' },
    )
    assert.deepEqual(classifyAdminPathname('/dev/sessions/sess_secret'), { page: 'dev_sessions', section: 'dev' })
    assert.deepEqual(classifyAdminPathname('/dev/computers/comp_1'), { page: 'dev_computers', section: 'dev' })
    assert.deepEqual(classifyAdminPathname('/finance/invoices/inv_1'), { page: 'finance', section: 'finance' })
    assert.deepEqual(classifyAdminPathname('/knowledge-base/tables/tbl_1'), { page: 'tables', section: 'documents' })
    assert.deepEqual(classifyAdminPathname('/admin/agents/agent_7'), { page: 'agents', section: 'admin' })
    assert.deepEqual(classifyAdminPathname('/admin/workflows/wf_3'), { page: 'workflows', section: 'admin' })
    assert.deepEqual(classifyAdminPathname('/settings/profile'), { page: 'personal_settings', section: 'settings' })
    assert.deepEqual(classifyAdminPathname('/search?query=secret+payroll'), { page: 'search', section: 'search' })
    assert.deepEqual(classifyAdminPathname('/login?launch=abc'), { page: 'auth_gate', section: 'auth' })
    assert.deepEqual(classifyAdminPathname('/app/family/lists'), { page: 'family', section: 'family' })
    assert.deepEqual(
      classifyAdminPathname('/shared/d_secretBearerToken123456789012345678901234'),
      { page: 'other', section: 'other' },
    )
  })

  test('maps viewport bands, platforms, and themes to closed enums', () => {
    assert.equal(mapViewportBandToBucket('base'), 'mobile')
    assert.equal(mapViewportBandToBucket('sm'), 'tablet')
    assert.equal(mapViewportBandToBucket('md'), 'tablet')
    assert.equal(mapViewportBandToBucket('lg'), 'desktop')
    assert.equal(mapViewportBandToBucket('2xl'), 'desktop')

    assert.equal(mapPlatformToSurface('web'), 'web')
    assert.equal(mapPlatformToSurface('windows'), 'desktop_windows')
    assert.equal(mapPlatformToSurface('macos'), 'desktop_macos')
    assert.equal(mapPlatformToSurface('linux'), 'desktop_linux')
    assert.equal(mapPlatformToSurface('ios'), 'mobile_ios')
    assert.equal(mapPlatformToSurface('android'), 'mobile_android')
    assert.equal(mapPlatformToSurface(null), 'web')

    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
    try {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { documentElement: { dataset: { theme: 'midnight', deviceAppearance: 'light' } } },
      })
      assert.equal(resolveAdminColorTheme(), 'dark')

      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { documentElement: { dataset: { theme: 'system', deviceAppearance: 'dark' } } },
      })
      assert.equal(resolveAdminColorTheme(), 'dark')

      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { documentElement: { dataset: { theme: 'nessie', deviceAppearance: 'dark' } } },
      })
      assert.equal(resolveAdminColorTheme(), 'light')
    } finally {
      if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
      else Reflect.deleteProperty(globalThis, 'document')
    }
  })

  test('default admin Mixpanel client is disabled when env vars are unset', () => {
    const client = createAdminMixpanelClient({})
    assert.equal(client.isConfigured(), false)
    assert.equal(client.isEnabled(), false)
    assert.equal(client.getRegion(), 'eu')
    assert.equal(client.track('app.page_viewed', { page: 'channels', section: 'channels' }), false)
  })

  test('operation observer forwards only closed operation names and boolean outcomes', async () => {
    const seen: Array<{ operation: string; succeeded: boolean }> = []
    attachProductOperationObserver((operation, succeeded) => {
      seen.push({ operation, succeeded })
    })
    try {
      const value = await observeProductOperation('chat_send', async () => ({ body: 'private message text' }))
      assert.deepEqual(value, { body: 'private message text' })
      await assert.rejects(
        observeProductOperation('document_create', async () => { throw new Error('private error') }),
        /private error/,
      )
      assert.deepEqual(seen, [
        { operation: 'chat_send', succeeded: true },
        { operation: 'document_create', succeeded: false },
      ])
    } finally {
      attachProductOperationObserver(null)
    }
  })
})
