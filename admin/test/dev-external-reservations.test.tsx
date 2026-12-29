import assert from 'node:assert/strict'
import test from 'node:test'
import type { BuildWorker, WorkerExternalReservation } from '@nessie/schemas'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  BuildSummary,
  reservationResourcesLabel,
  reservationShareLabel,
} from '../src/components/features/dev/builds/BuildRows'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { ApiFailure, setToken, setTransport } from '../vendor/builderella/api/client'
import { probeReservationManagementSupport } from '../vendor/builderella/api/hooks'

const GIB = 1024 ** 3
const now = 1_770_000_000_000
const reservationId = 'rsv_' + 'a'.repeat(32)

const baseWorker = (overrides: Partial<BuildWorker> = {}): BuildWorker => ({
  id: 'mch_' + '1'.repeat(32),
  executorId: '11111111-0000-4000-8000-000000000001',
  label: 'Maxis',
  reportedAt: now - 5_000,
  visibleBuilds: 0,
  state: 'ready',
  enrollment: 'enrolled',
  ceiling: { cpu: 12, memory: 48 * GIB },
  reserved: { cpu: 0, memory: 0 },
  free: { cpu: 12, memory: 48 * GIB },
  advisory: false,
  ...overrides,
})

test('BuildSummary preserves offline, stale, paused, and draining states alongside external reservations', async () => {
  await initializeLocalization()
  await i18n.changeLanguage('en-GB')
  const render = (worker: BuildWorker) =>
    renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <BuildSummary worker={worker} />
      </I18nextProvider>,
    )

  const exclusiveReservation: WorkerExternalReservation = {
    id: reservationId,
    share: { kind: 'whole' },
    exclusive: true,
    reserved: { cpu: 12, memory: 48 * GIB },
    owner: 'ondrej',
    reason: 'DeepTest2',
    createdAt: now - 60_000,
    expiresAt: now + 3_600_000,
  }

  for (const [overrides, expectedPrimary] of [
    [{ state: 'offline', enrollment: 'offline', free: null }, 'Offline'],
    [{ state: 'silent', enrollment: 'stale', free: null }, 'Stale'],
    [{ state: 'paused', enrollment: 'enrolled', free: null }, 'Paused in Builderella'],
    [{ state: 'draining', enrollment: 'enrolled', free: null }, 'Finishing existing builds'],
  ] as const) {
    const html = render(baseWorker({
      ...overrides,
      externalExclusive: true,
      externalReservations: [exclusiveReservation],
    }))
    assert.ok(html.includes(expectedPrimary), `expected "${expectedPrimary}" in: ${html}`)
    assert.ok(html.includes('Reserved externally'), `expected reservation badge in: ${html}`)
  }

  const onlineExclusive = render(baseWorker({
    state: 'reserved',
    free: { cpu: 0, memory: 0 },
    externalExclusive: true,
    externalReservations: [exclusiveReservation],
  }))
  assert.equal(onlineExclusive.match(/Reserved externally/g)?.length, 1)
})

test('reservation share and resource formatters render disk-only and mixed percent+disk leases', async () => {
  await initializeLocalization()
  await i18n.changeLanguage('en-GB')
  const t = i18n.getFixedT('en-GB', 'dev')

  const diskOnlyResources: WorkerExternalReservation = {
    id: reservationId,
    share: { kind: 'resources', cpu: 0, memory: 0, disk: 30 * GIB },
    exclusive: false,
    reserved: { cpu: 0, memory: 0, disk: 30 * GIB },
    owner: 'ci',
    reason: 'Scratch mirror',
    createdAt: now - 30_000,
    expiresAt: now + 1_800_000,
  }
  assert.equal(reservationShareLabel(diskOnlyResources, 'en-GB', t), '30 GiB disk')
  assert.equal(reservationResourcesLabel(diskOnlyResources.reserved, 'en-GB', t), '30 GiB disk')

  const diskOnlyPercent: WorkerExternalReservation = {
    ...diskOnlyResources,
    share: { kind: 'percent', cpuPercent: 0, memoryPercent: 0, disk: 20 * GIB },
    reserved: { cpu: 0, memory: 0, disk: 20 * GIB },
  }
  assert.equal(reservationShareLabel(diskOnlyPercent, 'en-GB', t), '20 GiB disk')

  const percentWithDisk: WorkerExternalReservation = {
    ...diskOnlyResources,
    share: { kind: 'percent', cpuPercent: 25, memoryPercent: 25, disk: 20 * GIB },
    reserved: { cpu: 3, memory: 12 * GIB, disk: 20 * GIB },
  }
  assert.equal(reservationShareLabel(percentWithDisk, 'en-GB', t), '25% CPU & memory · 20 GiB disk')
  assert.equal(reservationResourcesLabel(percentWithDisk.reserved, 'en-GB', t), '3 CPU · 12 GiB · 20 GiB disk')
})

test('probeReservationManagementSupport gates mutations on proxy and controller capability', async () => {
  setToken('tok-test')
  try {
    setTransport(async (method, path) => {
      assert.equal(method, 'GET')
      assert.equal(path, '/reservations')
      return { status: 200, body: [] }
    })
    assert.equal(await probeReservationManagementSupport(), 'supported')

    setTransport(async () => ({ status: 403, body: undefined }))
    assert.equal(await probeReservationManagementSupport(), 'proxy_unsupported')

    setTransport(async () => ({ status: 404, body: { code: 'not_found', message: 'No route' } }))
    assert.equal(await probeReservationManagementSupport(), 'controller_unsupported')

    setTransport(async () => ({ status: 403, body: { code: 'forbidden', message: 'Denied by controller' } }))
    await assert.rejects(() => probeReservationManagementSupport(), (error: unknown) =>
      error instanceof ApiFailure && error.status === 403 && error.code === 'forbidden')
  } finally {
    setToken(null)
  }
})
