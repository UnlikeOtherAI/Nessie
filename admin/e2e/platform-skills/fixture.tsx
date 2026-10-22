import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useSearchParams } from 'react-router-dom'
import { FinderFolderColumn } from '../../src/components/features/knowledge/finder/FinderFolderColumn'
import { KnowledgePane } from '../../src/components/features/knowledge/KnowledgePane'
import { DocumentBody } from '../../src/components/features/knowledge/DocumentBody'
import { PageEditor } from '../../src/components/features/knowledge/PageEditor'
import { VersionHistory } from '../../src/components/features/knowledge/VersionHistory'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { Dialog } from '../../src/components/shared/Dialog'
import { EmptyState } from '../../src/components/shared/EmptyState'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { Icon } from '../../src/components/primitives/icons'
import { NestedStage } from '../../src/navigation/NestedStage'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { KnowledgePageRecord, SavePageInput } from '../../src/facades/knowledge/hooks'
import { SEED, row, version } from './data'
import '../../src/styles.css'
import '@fontsource-variable/source-serif-4/wght.css'

const Fixture = () => {
  const [params, setParams] = useSearchParams()
  const [pages, setPages] = useState(SEED)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [notice, setNotice] = useState('')
  const [newSkill, setNewSkill] = useState(false)
  const [skillName, setSkillName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('Product guidance')
  const help = useHelpRail('platform-skills-preview', params.get('help') === '1' ? true : undefined)
  const folder = pages.find((page) => page.id === params.get('folder'))
  const bundle = folder && folder.parentPageId !== null && folder.parentPageId.endsWith('-category')
  const selected = pages.find((page) => page.id === params.get('document'))
  const edit = params.get('edit') === '1'
  const history = params.get('history') === '1'
  const denied = params.get('state') === 'denied'
  const empty = params.get('state') === 'empty'
  const go = (patch: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  })
  const open = (page: KnowledgePageRecord) => page.kind === 'folder'
    ? go({ document: null, folder: page.id }) : go({ document: page.id })
  const closeDocument = () => params.get('returnDocument') ? go({ document: params.get('returnDocument'),
    folder: params.get('returnFolder'), returnDocument: null, returnFolder: null })
    : go({ document: null, edit: null, history: null })
  const save = async (input: SavePageInput) => {
    const id = selected?.id ?? `new-${Date.now()}`
    setPages((current) => selected ? current.map((page) => page.id === id ? {
      ...page, title: input.title, latestVersion: version(id, input.body ?? '', (page.latestVersion?.versionNumber ?? 0) + 1),
    } : page) : [...current, row(id, input.title, input.parentPageId ?? folder?.id ?? null, input.body ?? '')])
    go({ document: id, edit: null })
    setNotice('Version saved. Publish the skill when the guidance is ready for agents.')
  }
  const crumbs: KnowledgePageRecord[] = []
  for (let ancestor = folder; ancestor; ancestor = pages.find((page) => page.id === ancestor?.parentPageId)) {
    crumbs.unshift(ancestor)
  }
  const closeEditor = () => go({ edit: null })
  const actions = denied ? [] : [
    { id: 'new-skill', label: 'New skill', priority: 100, primary: true,
      onSelect: () => setNewSkill(true) },
    ...(bundle || folder?.id.endsWith('-references') ? [
      { id: 'new-folder', label: 'New folder', priority: 50, onSelect: () => setCreatingFolder(true) },
      { id: 'new-document', label: 'New document', priority: 80, onSelect: () => go({ document: null, edit: '1' }) },
    ] : []),
  ]
  const reader = selected ? (
    <KnowledgePane onBack={closeDocument} title={selected.title === 'SKILL.md' ? folder?.title ?? selected.title : selected.title} bottomActions={[
      { id: 'edit', label: 'Edit', priority: 100, primary: true, onSelect: () => go({ edit: '1' }) },
      { id: 'history', label: 'History', priority: 70, onSelect: () => go({ history: '1' }) },
      { id: 'publish', label: 'Publish skill', priority: 60, onSelect: () => setNotice('Skill published. Agents can load this guidance.') },
    ]}>
      <article className="kb-reader mx-auto my-8 w-full max-w-3xl rounded-xl px-4 py-8 sm:px-8">
        <nav aria-label="Document location" className="mb-6 flex flex-wrap gap-2 text-sm text-[color:var(--tx3)]">
          <button onClick={closeDocument} type="button">Skills</button>
          {crumbs.map((crumb) => <span key={crumb.id}> / {crumb.title}</span>)}
          <span> / {selected.title}</span>
        </nav>
        {notice ? <p className="mb-6 text-sm text-[color:var(--success-text)]" role="status">{notice}</p> : null}
        <DocumentBody canWrite={false} page={selected} renderLink={({ children, href }) => href === 'references/browser.md'
          ? <a href="?folder=browser-references&document=browser-reference" onClick={(event) => {
            event.preventDefault()
            go({ document: 'browser-reference', folder: 'browser-references',
              returnDocument: selected.id, returnFolder: folder?.id ?? null })
          }}>{children}</a> : <a href={href} rel="noreferrer noopener" target="_blank">{children}</a>} />
      </article>
      <Dialog description={selected.title} onClose={() => go({ history: null })} open={history && !edit} size="xl" title="Version history">
        <VersionHistory canRestore onDownload={() => undefined} onRestore={() => {
          setNotice('Earlier guidance restored as a new version. Publish the skill when ready.')
          go({ history: null })
        }} page={selected} versions={[{ ...selected.latestVersion!,
          sourceRef: selected.sourceRef, visibilityReason: selected.visibilityReason,
          policyChainTrace: selected.policyChainTrace,
        }, version(selected.id,
          selected.latestVersion?.body?.replace('before interacting', 'before clicking') ?? '', 1)]} />
      </Dialog>
    </KnowledgePane>
  ) : null
  return (
    <main className="h-dvh bg-[color:var(--main)] text-[color:var(--tx)]">
      {!selected && !edit ? <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)} open={help.open} wide={help.wide}
        rail={<HelpRail id="skills-help" onClose={() => help.setOpen(false)}>
          <HelpRailSection title="Guidance agents can load">A skill is a named set of instructions for a particular job. Agents read its description, then load the instructions when they need them.</HelpRailSection>
          <HelpRailSection title="Platform management">Only platform superusers can create, edit or publish these skills. Organisation owners and admins cannot manage them.</HelpRailSection>
          <HelpRailSection title="Publish when ready">Saving keeps a new version for review. Publishing makes the skill's current guidance available to agents. History lets you restore an earlier version.</HelpRailSection>
        </HelpRail>}>
        <ScreenHeader actions={actions} flowOwnsBack leading={<Icon name="book" />} onBack={() => folder
          ? go({ folder: folder.parentPageId }) : setNotice('Preview: this doorway returns to Admin → Advanced.')}
          title={folder?.title ?? 'Skills'} />
        {denied ? <div className="p-[var(--page-gutter)]"><EmptyState title="Platform superuser access required">
          Skills are managed by platform superusers. Organisation owners and admins do not have access.
        </EmptyState></div> : <>
          <div className="flex items-center gap-3 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-3">
            <p className="flex-1 text-sm text-[color:var(--tx2)]">{folder ? 'Open a document to read or edit its guidance.' : 'Organise the guidance agents use for specific jobs.'}</p>
          </div>
          <nav aria-label="Current folder" className="flex min-h-11 flex-wrap gap-2 px-[var(--page-gutter)] py-2 text-sm text-[color:var(--tx3)]">
            <button onClick={() => go({ folder: null })} type="button">Skills</button>
            {crumbs.map((crumb) => <span key={crumb.id}> / <button onClick={() => go({ folder: crumb.id })} type="button">{crumb.title}</button></span>)}
          </nav>
          {empty ? <div className="px-[var(--page-gutter)]"><EmptyState title="Add the first skill" action={
            <button className="admin-button admin-button-primary" onClick={() => setNewSkill(true)} type="button">New skill</button>
          }>Give the skill a clear name and explain when an agent should use it.</EmptyState></div> : <div className="min-h-0 flex-1 overflow-auto px-[var(--page-gutter)]">
            <FinderFolderColumn columnActive creatingFolder={creatingFolder} emptyLabel="This folder has no guidance yet."
              onCancelFolder={() => setCreatingFolder(false)} onOpen={open} onSelect={() => undefined}
              onSubmitFolder={(title) => { setPages((current) => [...current, row(`folder-${Date.now()}`, title, folder?.id ?? null)]); setCreatingFolder(false) }}
              query={{ isError: false, isLoading: false, refetch: () => undefined }}
              rows={pages.filter((page) => page.parentPageId === (folder?.id ?? null))} selectedIds={[]} />
          </div>}
        </>}
      </HelpRailLayout> : null}
      <NestedStage active={Boolean(selected) && !edit} id="platform-skill:document" label="Back to skills" onBack={closeDocument} priority={40}>
        {reader}
      </NestedStage>
      <NestedStage active={edit} id="platform-skill:editor" label="Back from editor" onBack={closeEditor} priority={50} swipeable={false}>
        {edit ? <PageEditor bodyFormat="markdown" labelsEditable={false} mode={selected ? 'edit' : 'create'} onBack={closeEditor} onCancel={closeEditor} onSubmit={save}
          page={selected ?? null} pages={pages} parentPageId={folder?.id ?? null} spaceName="Skills" /> : null}
      </NestedStage>
      <Dialog onClose={() => setNewSkill(false)} open={newSkill} title="New skill">
        <form className="grid gap-5 p-5" onSubmit={(event) => {
          event.preventDefault()
          const categoryPage = pages.find((page) => page.parentPageId === null && page.title === category)
          const categoryId = categoryPage?.id ?? `category-${Date.now()}`
          const skillId = `skill-${Date.now()}`
          setPages((current) => [...current,
            ...(categoryPage ? [] : [row(categoryId, category, null)]),
            { ...row(skillId, skillName, categoryId), summary: description },
            row(`${skillId}-guide`, 'SKILL.md', skillId, `# ${skillName}\n\n${description}\n\n## Instructions\n\n`),
          ])
          setNewSkill(false)
          go({ document: `${skillId}-guide`, edit: '1', folder: skillId, state: null })
        }}>
          <label className="grid gap-2 text-sm">Name<input className="admin-input" onChange={(event) => setSkillName(event.target.value)} required value={skillName} /></label>
          <label className="grid gap-2 text-sm">When should an agent use it?<textarea className="admin-input" onChange={(event) => setDescription(event.target.value)} required rows={3} value={description} /></label>
          <label className="grid gap-2 text-sm">Category<input className="admin-input" list="skill-categories" onChange={(event) => setCategory(event.target.value)} required value={category} /></label>
          <datalist id="skill-categories"><option>Browser</option><option>Product guidance</option><option>Authoring</option></datalist>
          <div className="flex justify-end gap-3"><button className="admin-button admin-button-secondary" onClick={() => setNewSkill(false)} type="button">Cancel</button><button className="admin-button admin-button-primary" type="submit">Write instructions</button></div>
        </form>
      </Dialog>
    </main>
  )
}

const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const client = createApiClient({ baseUrl: '', token: 'platform-skills-preview' })
document.documentElement.dataset.theme = 'nessie'
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><ApiClientProvider client={client}><BrowserRouter><LocalBackProvider>
    <AssistantFixtureProvider><Fixture /></AssistantFixtureProvider>
  </LocalBackProvider></BrowserRouter></ApiClientProvider></QueryClientProvider>,
))
