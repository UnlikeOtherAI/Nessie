import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ContextMenu } from '../../src/components/overlays/ContextMenu'
import { useContextMenu } from '../../src/components/overlays/useContextMenu'
import { Row, RowList } from '../../src/components/shared/RowList'
import { FinderRow } from '../../src/components/features/knowledge/finder/FinderRow'
import { buildFinderMenu, type FinderMenuHandlers } from '../../src/components/features/knowledge/finder/finder-menu'
import { clickModifier, emptyFinderSelection, finderSelectionReducer } from
  '../../src/components/features/knowledge/finder/finder-selection'
import '../../src/styles.css'
import { PickerOwners } from './PickerOwners'

let beforeAction: (() => Promise<void>) | undefined
let preparing = false
let release: (() => void) | undefined
let pageEpoch = crypto.randomUUID()
const tools = createPageTools({ document, epoch: () => pageEpoch, roots: () => siteAgentHostRoots(document),
  back: () => undefined, showHelp: () => false, beforeAction: () => beforeAction?.() ?? Promise.resolve() })
const Fixture = () => {
  const [selection, dispatch] = useReducer(finderSelectionReducer, undefined, () => emptyFinderSelection('folder'))
  const [titles, setTitles] = useState(['Plan', 'Notes', 'Outline'])
  const [opened, setOpened] = useState(0)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  const [info, setInfo] = useState('')
  const [checked, setChecked] = useState(false)
  const [tab, setTab] = useState(false)
  const [queue, setQueue] = useState('inbox')
  const [doubled, setDoubled] = useState(0)
  const [background, setBackground] = useState(0)
  const [unstable, setUnstable] = useState(true)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const menu = useContextMenu()
  const order = titles.map((_, index) => String(index))
  const noop = () => undefined
  const handlers: FinderMenuHandlers = {
    open: () => setOpened((count) => count + 1), openEditor: noop, getInfo: () => setInfo(titles[active]!),
    sharing: noop, versionHistory: noop, publish: noop, rename: () => setRenaming(active), copyLink: noop,
    remove: noop, download: noop, uploadVersion: noop, newFolderInside: noop, newDocumentInside: noop,
    showInFolder: noop, removeShare: noop, retryIndexing: noop, refresh: noop, openTicket: noop,
    openProject: noop, openAgent: noop, spaceSettings: noop, newDocument: noop,
  }
  const items = buildFinderMenu({
    target: { kind: 'page', page: { id: String(active), title: titles[active]!, kind: 'document',
      status: 'published' }, virtual: false },
    capabilities: { canWrite: true, canManageAccess: true, accessMode: 'personal', canShare: true, actorIsPerson: true },
    handlers,
  })
  return <main className="mx-auto grid max-w-2xl gap-5 p-5">
    <h1>Documents Finder gestures</h1>
    <RowList label="Documents" role="listbox" variant="finder">
      {titles.map((title, index) => <FinderRow columnActive id={String(index)} key={index} kind="document"
        onContextMenu={(event) => {
          setActive(index); returnFocusRef.current = event.currentTarget; menu.openAt(event)
        }}
        onOpen={() => setOpened((count) => count + 1)}
        onSelect={(event) => dispatch({ type: 'click', columnKey: 'folder', id: String(index), order,
          modifier: clickModifier(event) })}
        openGesture="double" rename={renaming === index ? {
          onCancel: () => setRenaming(null), onSubmit: (value) => {
            setTitles((current) => current.map((name, at) => at === index ? value : name)); setRenaming(null)
          },
        } : undefined}
        selected={selection.ids.includes(String(index))} tabIndex={index === 0 ? 0 : -1} title={title} variant="item" />)}
    </RowList>
    <p data-testid="selection">{selection.ids.join(',')}</p><p data-testid="opened">{opened}</p>
    <p data-testid="info">{info}</p>
    <RowList><Row onClick={noop} onDoubleClick={() => setDoubled((count) => count + 1)} title="Shared double action" /></RowList>
    <p data-testid="doubled">{doubled}</p>
    <div aria-label="Folder background" className="h-24 border border-[color:var(--sep)] p-3"
      data-nessie-site-agent-context-only="" data-nessie-site-agent-gestures="context"
      onContextMenu={(event) => { event.preventDefault(); setBackground((count) => count + 1) }}>Folder background</div>
    <p data-testid="background">{background}</p>
    <label><input aria-label="Notify" checked={checked} onChange={(event) => setChecked(event.target.checked)}
      type="checkbox" />Notify</label>
    <input aria-label="Partial choice" ref={(element) => { if (element) element.indeterminate = true }} type="checkbox" />
    <label><input aria-label="Uncontrolled choice" type="checkbox" />Uncontrolled choice</label>
    <button aria-selected={tab} onClick={() => setTab((value) => !value)} role="tab">Details tab</button>
    <button aria-expanded="false" aria-pressed="mixed">Stateful action</button>
    <label>Queue<select aria-label="Queue" onChange={(event) => setQueue(event.target.value)} value={queue}>
      <option value="inbox">Inbox</option><option value="later">Later</option></select></label>
    <button disabled data-nessie-site-agent-gestures="double context">Disabled gesture</button>
    <button data-nessie-private data-nessie-site-agent-gestures="context">PRIVATE_GESTURE_SENTINEL</button>
    <button onClick={() => undefined}>Primary only</button>
    {unstable && <button data-nessie-site-agent-gestures="double" onClick={() => setUnstable(false)}
      onDoubleClick={() => setInfo('UNSAFE_DOUBLE_SENTINEL')}>Changing gesture owner</button>}
    <button data-nessie-site-agent-gestures="double" onClick={() => { pageEpoch = crypto.randomUUID() }}
      onDoubleClick={() => setInfo('UNSAFE_DOUBLE_SENTINEL')}>Retiring gesture page</button>
    <PickerOwners />
    <ContextMenu anchor={menu.anchor} items={items} label="Document actions" onClose={menu.close}
      returnFocusRef={returnFocusRef} />
  </main>
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<LocalBackProvider><Fixture /></LocalBackProvider>)
Object.assign(window, { siteAgentGestureFixture: { tools, dispose: () => tools.dispose(),
  holdAction: () => { beforeAction = () => new Promise<void>((resolve) => { preparing = true; release = resolve }) },
  preparing: () => preparing, releaseAction: () => { beforeAction = undefined; preparing = false; release?.() },
} })
