import { CalendarExample } from './CalendarExample'
import { ComponentDirectory } from './ComponentDirectory'
import { LineDiffView } from '../../src/components/shared/LineDiffView'
import { useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { Input, Select, Textarea } from '../../src/components/shared/FormControls'
import { FormField } from '../../src/components/shared/FormField'
import { Checkbox } from '../../src/components/primitives/Checkbox'
import { Switch } from '../../src/components/primitives/Switch'
import { TabBar } from '../../src/components/primitives/TabBar'
import { LabelPill } from '../../src/components/primitives/LabelPill'
import { SectionLabel } from '../../src/components/primitives/SectionLabel'
import { Pill } from '../../src/components/primitives/Pill'
import { Notice } from '../../src/components/primitives/Notice'
import { IdentityTile } from '../../src/components/primitives/IdentityTile'
import { Card } from '../../src/components/shared/Card'
import { KeyValueList } from '../../src/components/shared/KeyValueList'
import { DataTable } from '../../src/components/shared/DataTable'
import { Row, RowList } from '../../src/components/shared/RowList'
import { PaginationFooter } from '../../src/components/shared/PaginationFooter'
import { EmptyState } from '../../src/components/shared/EmptyState'
import { SaveStatus } from '../../src/components/shared/SaveStatus'
import { QueryState } from '../../src/components/shared/QueryState'
import { Skeleton } from '../../src/components/primitives/Skeleton'
import { Dialog } from '../../src/components/shared/Dialog'
import { ContextMenu } from '../../src/components/overlays/ContextMenu'
import { useContextMenu } from '../../src/components/overlays/useContextMenu'
import '../../src/styles.css'

const families = ['directory', 'calendar', 'pagination', 'diff', 'controls', 'selection', 'status', 'identity', 'containers', 'lists', 'feedback', 'navigation', 'overlays']
const sourcePath = (source: string) => source.startsWith('../') ? source.slice(3) : 'components/' + source
const sourceRoot = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/branch/main/admin/src/'
const consumers: Record<string, string> = {
  calendar: 'family/calendar/FamilyCalendarPage.tsx',
  pagination: 'pages/TaskSetsPage.tsx',
  diff: 'components/features/agent-store/publish/PublishDiff.tsx',
  controls: 'pages/project/BoardSettingsPage.tsx',
  selection: 'pages/comms/ConnectMetaForm.tsx',
  status: 'components/shared/IdentitySelect.tsx',
  identity: 'components/shared/AgentAvatar.tsx',
  containers: 'components/features/apps/AppOverviewTab.tsx',
  lists: 'pages/TaskSetsPage.tsx',
  feedback: 'pages/settings/team/TeamProfilePage.tsx',
  navigation: 'pages/ToolsPage.tsx',
  overlays: 'pages/WorkflowDesignerPage.tsx',
}
const noop = () => undefined
const Section = ({ name, sources, children }: {
  name: string
  sources: [string, ...string[]]
  children: ReactNode
}) => (
  <section className="space-y-4" data-family={name}>
    <h2 className="text-xl font-semibold">{name}</h2>
    <div className="flex flex-wrap gap-3">{sources.map((source) => (
      <a className="underline break-all" href={`${sourceRoot}${sourcePath(source)}.tsx`} key={source}>{sourcePath(source)}</a>
    ))}</div>
    <pre className="overflow-x-auto text-xs">{`import { ${sources[0] === 'shared/FormControls' ? 'Input, Select, Textarea' : sources[0].split('/').at(-1)} } from './${sourcePath(sources[0])}'`}</pre>
    <p><a className="underline" href={`https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/branch/main/admin/src/${consumers[name]}`}>
      Existing consumer: {consumers[name]}</a></p>
    {children}
  </section>
)
const Fixture = () => {
  const family = new URLSearchParams(location.search).get('family') ?? 'directory'
  const menu = useContextMenu()
  const menuButton = useRef<HTMLButtonElement>(null)
  const [checked, setChecked] = useState(false)
  const [tab, setTab] = useState('first')
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(25)
  const count = Math.ceil(64 / size)
  const [open, setOpen] = useState(new URLSearchParams(location.search).get('state') === 'open')
  const items = [{ value: 'first', label: 'First' }, { value: 'second', label: 'Second' },
    { value: 'disabled', label: 'Unavailable', disabled: true }]
  const facts = [{ label: 'Owner', value: 'Alex' }, { label: 'Reference', value: 'sample-01', mono: true }]
  const table = { columns: [{ key: 'name', header: 'Name', render: (row: { name: string }) => row.name }],
    rowKey: (row: { name: string }) => row.name, expandable: false, label: 'Example records' }
  return <LocalBackProvider><main className="min-h-screen space-y-6 bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
    <h1 className="text-2xl font-semibold">UI source catalog</h1>
    <nav aria-label="Component families" className="flex flex-wrap gap-3">{families.map((name) => (
      <a className="underline" href={`?family=${name}`} key={name} aria-current={family === name ? 'page' : undefined}>{name}</a>
    ))}</nav>
    {family === 'directory' && <ComponentDirectory />}
    {family === 'calendar' && <Section name="calendar" sources={['../family/calendar/WeekStrip', '../family/calendar/Agenda', '../family/calendar/CalendarEntry']}>
      <CalendarExample />
    </Section>}
    {family === 'diff' && <Section name="diff" sources={['shared/LineDiffView']}>
      <LineDiffView lines={[{ kind: 'same', text: 'Agenda' }, { kind: 'removed', text: 'Friday' }, { kind: 'added', text: 'Thursday' }]} />
    </Section>}
    {family === 'pagination' && <Section name="pagination" sources={['shared/PaginationFooter', 'shared/PageNavigation', 'shared/LoadMoreButton']}>
      <PaginationFooter page={page} pageCount={count} pageSize={size} label={`${page * size + 1}–${Math.min((page + 1) * size, 64)} of 64`}
        canPrevious={page > 0} canNext={page + 1 < count} onPageChange={setPage}
        onPageSizeChange={(next) => { setPage(0); setSize(next) }} />
    </Section>}
    {family === 'controls' && <Section name="controls" sources={['shared/FormControls', 'shared/FormField']}>
      <div className="flex flex-wrap gap-3">{['primary', 'secondary', 'danger'].map((variant) => (
        <button className={`admin-button admin-button-${variant}`} key={variant} type="button">{variant}</button>
      ))}<button className="admin-button" disabled type="button">Disabled</button></div>
      <FormField label="Name" help="Default input with help"><Input defaultValue="Example" /></FormField>
      <FormField label="Compact reference"><Input size="compact" mono defaultValue="sample-01" /></FormField>
      <FormField label="Invalid name" error="Enter a name."><Input /></FormField>
      <FormField label="Disabled field"><Input disabled defaultValue="Unavailable" /></FormField>
      <FormField label="Choice"><Select><option>First</option><option>Second</option></Select></FormField>
      <FormField label="Description"><Textarea defaultValue="A short description." /></FormField>
    </Section>}
    {family === 'selection' && <Section name="selection" sources={['primitives/Checkbox', 'primitives/Switch']}>
      {(['default', 'row', 'touch'] as const).map((target) => <Checkbox key={target} target={target}
        checked={checked} onChange={setChecked} label={`${target} checkbox`} description="Interactive example" />)}
      <Checkbox checked disabled onChange={noop} label="Disabled checkbox" />
      <div className="flex flex-wrap gap-4">{([false, true, 'mixed'] as const).map((value) => (
        <Switch key={String(value)} checked={value} label={`Switch ${value}`} onChange={noop} />
      ))}<Switch checked disabled label="Disabled switch" onChange={noop} /></div>
      <p>Checkbox supports checked and unchecked. Mixed is a Switch state.</p>
    </Section>}
    {family === 'status' && <Section name="status" sources={['primitives/Pill', 'primitives/Notice', 'primitives/LabelPill', 'primitives/SectionLabel']}>
      <div className="flex flex-wrap gap-3">{(['accent', 'danger', 'info', 'muted', 'outline', 'success', 'warning'] as const)
        .map((tone) => <Pill key={tone} tone={tone}>{tone}</Pill>)}</div>
      <SectionLabel>Section label</SectionLabel>
      <div className="flex flex-wrap gap-3"><LabelPill color="#538c70" name="Project label" />
        <LabelPill color="#538c70" name="External label" external />
        <LabelPill color="#538c70" name="Removable label" size="sm" onRemove={noop} /></div>
      <Pill radius="chip" size="sm" uppercase={false}>Small sentence-case chip</Pill>
      {(['danger', 'info', 'neutral', 'success', 'warning'] as const).map((tone) => <Notice key={tone} tone={tone}>
        {tone} notice</Notice>)}
    </Section>}
    {family === 'identity' && <Section name="identity" sources={['primitives/IdentityTile']}>
      <div className="flex flex-wrap items-end gap-4">{[24, 32, 48, 56].map((size) => (
        <IdentityTile key={size} size={size} imageUrl={null} fallback={{ kind: 'initials', text: 'AL' }} label={`Alex ${size}`} />
      ))}<IdentityTile size={48} imageUrl={null} fallback={{ kind: 'glyph', glyph: '🌿' }} label="Project" />
      <IdentityTile size={48} imageUrl={null} muted border fallback={{ kind: 'initials', text: 'NA' }} label="Muted" /></div>
    </Section>}
    {family === 'containers' && <Section name="containers" sources={['shared/Card', 'shared/KeyValueList']}>
      <Card variant="row">Row card</Card><Card tone="attention">Attention card</Card>
      <Card><KeyValueList items={facts} /></Card><KeyValueList items={facts} />
      <KeyValueList items={facts} layout="grid" />
    </Section>}
    {family === 'lists' && <Section name="lists" sources={['shared/DataTable', 'shared/RowList']}>
      <DataTable {...table} rows={[{ name: 'Alpha' }, { name: 'Beta' }]} />
      <DataTable {...table} rows={[]} empty="No records yet." />
      <DataTable {...table} rows={[]} loading />
      <h3 className="font-semibold">Embedded dashboard table</h3>
      <DataTable {...table} presentation="embedded" rows={[{ name: 'Alpha' }, { name: 'Beta' }]} />
      <DataTable {...table} presentation="embedded" rows={[]} empty="No dashboard records." />
      <RowList label="Example list"><Row title="Alpha" /><Row title="Beta" /></RowList>

    </Section>}
    {family === 'feedback' && <Section name="feedback" sources={['shared/EmptyState', 'shared/QueryState', 'shared/SaveStatus', 'primitives/Skeleton']}>
      <EmptyState title="No records">Create the first record to begin.</EmptyState>
      <QueryState loadingLabel="Loading records…" errorLabel="Records could not load."
        query={{ isError: true, isLoading: false, refetch: noop }}>{() => null}</QueryState>
      <div className="flex flex-wrap gap-4">{(['idle', 'saving', 'saved', 'failed'] as const).map((state) => (
        <SaveStatus key={state} state={state} onRetry={noop} />
      ))}</div><Skeleton variant="detail" />
    </Section>}
    {family === 'navigation' && <Section name="navigation" sources={['primitives/TabBar']}>
      <TabBar ariaLabel="Example tabs" items={items} value={tab} onChange={setTab} />
      <TabBar ariaLabel="Example choices" items={items} value={tab} onChange={setTab} role="radiogroup" fullWidth />
      <p>Fixture state is local. Product tabs use useTabParam to preserve Back and shared links.</p>
    </Section>}
    {family === 'overlays' && <Section name="overlays" sources={['shared/Dialog', 'overlays/ContextMenu']}>
      <button className="admin-button" onClick={() => setOpen(true)} type="button">Open dialog</button>
      <button className="admin-button" ref={menuButton} onClick={(event) => menu.openFor(event.currentTarget)}
        type="button">Open menu</button>
      <ContextMenu anchor={menu.anchor} onClose={menu.close} returnFocusRef={menuButton} label="Example actions"
        items={[{ kind: 'item', id: 'edit', label: 'Edit', onSelect: menu.close },
          { kind: 'item', id: 'disabled', label: 'Unavailable', disabled: true, onSelect: noop },
          { kind: 'separator' }, { kind: 'item', id: 'remove', label: 'Remove', destructive: true, onSelect: menu.close }]} />
      <Dialog open={open} onClose={() => setOpen(false)} title="Example dialog">
        <FormField label="Record name"><Input defaultValue="Alpha" /></FormField>
        <button className="admin-button mt-4" onClick={() => setOpen(false)} type="button">Done</button>
      </Dialog>
    </Section>}
  </main></LocalBackProvider>
}
if (new URLSearchParams(location.search).get('family') === 'calendar') document.documentElement.dataset.shell = 'family'
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Catalog root missing')
createRoot(root).render(<RouterProvider router={createMemoryRouter([{ path: '*', element: <Fixture /> }])} />)
