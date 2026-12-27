import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { KelpieHome } from '../../src/components/features/kelpie/KelpieHome'
import { KelpiePicker } from '../../src/components/features/kelpie/KelpiePicker'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import { KelpieComposerFixture } from './composer'
import { KelpieNativeFixtureProvider } from './native-provider'
import { BrowserReadFixture } from './read-recovery'

const devices: KelpieAccountDevice[] = ['ready', 'paused', 'offline', 'revoked', 'standby'].map((status, i) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${i + 1}`, installationId: `bbbbbbbb-0000-4000-8000-00000000000${i + 1}`,
  label: ['Studio Mac', 'Travel phone', 'Home Windows PC', 'Old Linux laptop', 'Study desktop'][i]!,
  platform: ['macos', 'android', 'windows', 'linux', 'windows'][i]!,
  capabilities: status === 'standby' ? ['browser.control.v1', 'browser.present.v1'] : ['browser.control', 'page.extract'],
  status: status as KelpieAccountDevice['status'],
  modelReady: i === 0, modelInstalled: i < 2, modelCapabilities: i < 2 ? ['text'] : [],
  delegatedBrowsing: false, lastSeenAt: '2026-10-11T12:00:00.000Z',
}))
const initialJobs: KelpieJobSummary[] = [{
  id: 'cccccccc-0000-4000-8000-000000000001', deviceId: devices[0]!.id,
  threadId: 'dddddddd-0000-4000-8000-000000000001', operation: 'extract', state: 'accepted',
  createdAt: '2026-10-11T12:00:00.000Z', finishedAt: null, cancelling: false,
}]
const read = <T,>(data: T[], isPending = false) => ({
  data, isError: false, isPending, isFetching: isPending, refetch: () => undefined,
})
const Fixture = () => {
  const { t } = useTranslation('kelpie')
  const state = new URLSearchParams(window.location.search).get('state')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [jobs, setJobs] = useState(initialJobs)
  const [allowed, setAllowed] = useState(false)
  const stop = (id: string) => setJobs(current => current.map(job => job.id === id
    ? { ...job, cancelling: true } : job))
  const rows = state === 'empty' ? [] : devices.map(device => allowed && device.status === 'revoked'
    ? { ...device, status: 'offline' as const } : device)
  return <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8" data-ready="true">
    <header className="border-b border-[color:var(--br)] pb-4"><h1 className="text-xl font-semibold">Connected accounts</h1></header>
    {state === 'error' || state === 'devices-error' || state === 'jobs-error'
      ? <BrowserReadFixture devices={devices} jobs={jobs} state={state} />
      : <KelpieHome devices={read(rows, state === 'loading')} jobs={read(state === 'empty' ? [] : jobs)}
        actionError={state === 'action-error' ? 'Could not stop this browser job. Try again.' : undefined}
        onDisconnect={() => undefined} onAllow={() => setAllowed(true)} onStop={stop} />}
    <section className="space-y-3 border-t border-[color:var(--br)] pt-4">
      <h2 className="font-semibold">Conversation</h2>
      <button type="button" data-testid="fixture-picker" className="admin-button admin-button-secondary min-h-11"
        onClick={() => setOpen(true)}>
        {t('choose')}
      </button>
      <output className="block text-sm" data-testid="selection">{selected ? `Selected browser: ${rows.find(device => device.id === selected)?.label}` : 'No browser selected'}</output>
    </section>
    <KelpiePicker open={open} onClose={() => setOpen(false)} devices={read(rows)} jobs={read(jobs)} selectedId={selected}
      actionError={state === 'action-error' ? 'Could not stop this browser job. Try again.' : undefined}
      onSelect={device => setSelected(device.id)} onClear={() => setSelected(null)} onStop={stop} />
    <KelpieComposerFixture devices={rows} jobs={jobs} />
  </main>
}
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Kelpie fixture root missing.')
document.documentElement.dataset.theme = 'nessie'
void initializeLocalization().then(() => createRoot(root).render(
  <BrowserRouter><LocalBackProvider>
    <KelpieNativeFixtureProvider><Fixture /></KelpieNativeFixtureProvider>
  </LocalBackProvider></BrowserRouter>,
))
