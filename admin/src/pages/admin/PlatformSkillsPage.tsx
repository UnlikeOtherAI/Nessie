import { useOpenRoute } from '../../navigation/useOpenRoute'
import { appDocumentPath } from '../../lib/team-path'
import { useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import {
  PlatformSkillIdParamsSchema, PlatformSkillPageParamsSchema, type PlatformSkill, type PlatformSkillPage,
} from '@nessie/schemas'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { QueryState } from '../../components/shared/QueryState'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { FormError } from '../../components/shared/FormActions'
import { Pill } from '../../components/primitives/Pill'
import { Icon } from '../../components/primitives/icons'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../components/shared/HelpRail'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FinderFolderColumn } from '../../components/features/knowledge/finder/FinderFolderColumn'
import { KnowledgePane } from '../../components/features/knowledge/KnowledgePane'
import { DocumentBody } from '../../components/features/knowledge/DocumentBody'
import { PageEditor } from '../../components/features/knowledge/PageEditor'
import { createRecoverablePageSave } from '../../components/features/knowledge/recoverable-page-save'
import type { PageSaveAttempt } from '../../components/features/knowledge/page-save-attempt'
import { SkillDetailsDialog, type SkillDetailsInput } from '../../components/features/platform-skills/SkillDetailsDialog'
import { SkillCatalogue } from '../../components/features/platform-skills/SkillCatalogue'
import { SkillCategoriesDialog } from '../../components/features/platform-skills/SkillCategoriesDialog'
import { SkillImportDialog } from '../../components/features/platform-skills/SkillImportDialog'
import { CatalogContentCheckDetails } from '../../components/shared/CatalogContentCheckDetails'
import { SkillClassification } from '../../components/features/platform-skills/SkillClassification'
import { SkillSourceFooter } from '../../components/features/platform-skills/PublishedSkillReader'
import { FormField } from '../../components/shared/FormField'
import { Input, Select } from '../../components/shared/FormControls'
import { SkillHistoryDialog } from '../../components/features/platform-skills/SkillHistoryDialog'
import { referencePage, skillDocument, skillFolder } from '../../components/features/platform-skills/document-model'
import { useLocalBack } from '../../navigation/LocalBackContext'
import { NestedStage, useNestedStageHosted } from '../../navigation/NestedStage'
import {
  skillPath, usePlatformSkills, usePlatformSkill, usePlatformSkillPages,
  usePlatformSkillPage, usePlatformSkillMutation, usePlatformSkillCategories,
  usePlatformSkillAccess, usePlatformSkillDenial, usePlatformSkillReview,
} from '../../facades/platform-skills/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import type { SavePageInput } from '../../facades/knowledge/hooks'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'

export const PLATFORM_SKILLS_HOME = '/admin/advanced/skills'
const deniedError = (error: unknown) => error instanceof ApiClientError && error.status === 403

/** Render and data gates both depend on platform authority; organisation roles grant neither. */
export const PlatformSkillsPage = () => {
  const { t } = useTranslation('platformSkills')
  const authorised = useIsSuperAdmin()
  return authorised ? <PlatformSkillsWorkspace /> : <div className="flex h-full flex-col">
    <ScreenHeader leading={<Icon name="book" />} title={t('title')} />
    <div className="p-[var(--page-gutter)]"><EmptyState title={t('deniedTitle')}>{t('denied')}</EmptyState></div>
  </div>
}

const PlatformSkillsWorkspace = () => {
  const { t } = useTranslation('platformSkills')
  const navigate = useOpenRoute()
  const location = useLocation()
  const locationRef = useRef(location)
  locationRef.current = location
  const creationOwners = useRef(new Map<string, object>())
  const saveCreation = useRef(createRecoverablePageSave<PlatformSkillPage>())
  const route = useParams()
  const parsed = route.pageId ? PlatformSkillPageParamsSchema.safeParse(route)
    : PlatformSkillIdParamsSchema.safeParse(route)
  const skillId = parsed.success ? parsed.data.skillId : undefined
  const pageId = route.pageId && parsed.success ? route.pageId : undefined
  const [params, setParams] = useSearchParams()
  const category = params.get('category')
  const categoryId = params.get('categoryId')
  const search = params.get('query') ?? '', status = params.get('status') ?? ''
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const help = useHelpRail('platform-skills')
  const hosted = useNestedStageHosted()
  const access = usePlatformSkillAccess()
  const enabled = access
  const library = usePlatformSkills(!skillId && enabled, category ?? undefined, search || undefined, status
    || undefined, categoryId ?? undefined)
  const categoriesQuery = usePlatformSkillCategories(enabled)
  const skillQuery = usePlatformSkill(skillId, enabled)
  const pagesQuery = usePlatformSkillPages(skillId, enabled)
  const pageQuery = usePlatformSkillPage(skillId, pageId, enabled)
  const reviewQuery = usePlatformSkillReview(skillId, enabled)
  const readErrors = [library.query.error, categoriesQuery.query.error,
    skillQuery.error, pagesQuery.error, pageQuery.error]
  usePlatformSkillDenial(readErrors.find(deniedError))
  const mutation = usePlatformSkillMutation()
  const skill = skillQuery.data
  const pages = (pagesQuery.data ?? []).filter((page) => page.status !== 'archived')
  const folder = pages.find((page) => page.id === params.get('folder') && page.kind === 'folder')
  const page = pageQuery.data
  const editing = Boolean(skillId && params.get('edit'))
  const history = params.get('history') === '1'
  const skillHome = `${PLATFORM_SKILLS_HOME}/${skillId}`
  const closeEditor = () => go({ edit: null, title: null })
  const go = (patch: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })
  const message = (failure: unknown) => failure instanceof ApiClientError && failure.status === 409
    ? t('conflict') : formErrorMessage(failure, t('saveError'))
  const run: typeof mutation.mutateAsync = async (input) => {
    setError('')
    setNotice('')
    try { return await mutation.mutateAsync(input) } catch (failure) {
      setError(message(failure))
      throw failure
    }
  }
  const operate = (input: Parameters<typeof run>[0], success?: () => void) => {
    void run(input).then(success).catch(() => undefined)
  }
  // A skill's details save as they change, in their dialog, over the revision it last read; a new
  // skill is made once and opens on its instructions. The dialog says how each write went.
  const saveDetails = async (input: SkillDetailsInput, revision?: number) => {
    const result = await mutation.mutateAsync({ method: skill ? 'patch' : 'post', result: 'skill',
      path: skill ? skillPath(skill.id) : '/api/v1/agents/platform-skills',
      body: skill ? { ...input, revision: revision ?? skill.revision } : { ...input, slug: `skill-${crypto.randomUUID()}` },
    }) as PlatformSkill
    if (!skill) {
      setDetailsOpen(false)
      navigate(`${PLATFORM_SKILLS_HOME}/${result.id}?edit=new&title=SKILL.md`)
    }
    return result
  }
  const editorDraftIdentity = `platform-skill:${skillId}:${pageId ?? folder?.id ?? 'new'}`
  const saveDocument = async (input: SavePageInput, _publish?: boolean, attempt?: PageSaveAttempt) => {
    const locationKey = location.key
    attempt?.bindEditorOwner(() => locationRef.current.key === locationKey)
    const write = async (values: SavePageInput, target?: PlatformSkillPage) => await run({
      method: target ? 'patch' : 'post', result: 'page',
      path: `${skillPath(skillId!)}/pages${target ? `/${target.id}` : ''}`, body: {
        title: target?.kind === 'folder' || values.title.endsWith('.md') ? values.title : `${values.title}.md`,
        parentPageId: values.parentPageId ?? null,
        ...(target?.kind === 'folder' ? {} : { body: values.body ?? '', changeComment: values.changeComment ?? undefined }),
        ...(target ? { revision: target.revision } : { kind: 'document' }),
      },
    }) as PlatformSkillPage
    let owner = creationOwners.current.get(editorDraftIdentity)
    if (!owner) { owner = {}; creationOwners.current.set(editorDraftIdentity, owner) }
    const result = pageId && page ? await write(input, page) : await saveCreation.current({
      editor: owner, values: input, publish: false, create: (values) => write(values),
      update: (values, previous) => write(values, previous),
    })
    if (locationRef.current.key !== locationKey || attempt?.completeDraft() === false) return
    creationOwners.current.delete(editorDraftIdentity)
    setNotice(t('versionSaved'))
    navigate(result.kind === 'folder' ? `${skillHome}?folder=${result.id}` : `${skillHome}/pages/${result.id}`,
      { replace: true })
  }
  const pathPages = []
  const visited = new Set<string>()
  for (let current = folder ?? pages.find((item) => item.id === page?.parentPageId); current;
    current = pages.find((item) => item.id === current?.parentPageId)) {
    if (visited.has(current.id)) break
    visited.add(current.id)
    pathPages.unshift(current)
  }
  const backFolder = () => folder ? go({ folder: folder.parentPageId })
    : go({ category: null, cursor: null, trail: null, page: null, scope: null })
  useLocalBack({ active: !pageId && !editing && Boolean(folder || category), id: 'platform-skill:folder',
    label: t('back'), onBack: backFolder, priority: 40 })
  const forbidden = !access || readErrors.some(deniedError)
  if (forbidden) return <div className="flex h-full flex-col"><ScreenHeader title={t('title')} />
    <div className="p-[var(--page-gutter)]"><EmptyState title={t('deniedTitle')}>{t('denied')}</EmptyState></div></div>
  if (route.skillId && !skillId) return <div className="flex h-full flex-col"><ScreenHeader title={t('title')} />
    <div className="p-[var(--page-gutter)]"><FormError>{t('loadError')}</FormError></div></div>

  const publication = skill ? <div className="flex flex-wrap items-center gap-3">
    <Pill tone={skill.publishedReleaseId ? 'success' : 'muted'}>{t(skill.publishedReleaseId
      ? 'published' : 'draft')}</Pill>
    <span className="text-sm text-[color:var(--tx2)]">
      {t(skill.publishedReleaseId ? 'publishedHelp' : 'draftHelp')}</span>
    <span className="text-sm text-[color:var(--tx2)]" role="status">{t('checkStatus', {
      status: t(`check.${reviewQuery.data?.review?.state ?? 'notChecked'}`) })}</span>
    <SkillClassification value={skill.origin === 'nessie' ? 'nessie_made' : skill.endorsed ? 'nessie_approved'
      : reviewQuery.data?.review?.state === 'clean' ? 'checked' : 'public_unverified'} />
  </div> : null
  const actions: PageHeaderAction[] = skillId ? [
    { id: 'new-document', label: t('newDocument'), priority: 100, primary: true,
      onSelect: () => go({ edit: 'new', title: null }) },
    { id: 'new-folder', label: t('newFolder'), priority: 70, onSelect: () => setCreatingFolder(true) },
    ...(folder ? [{ id: 'folder-details', label: t('editFolder'), priority: 65,
      onSelect: () => navigate(`${skillHome}/pages/${folder.id}?edit=1`) },
    { id: 'archive-folder', label: t('archive'), priority: 10, onSelect: () => setArchiveOpen(true) }] : []),
    { id: 'details', label: t('details'), priority: 60, onSelect: () => setDetailsOpen(true), disabled: !skill },
    { id: 'check', label: t('checkContent'), priority: 85,
      disabled: !skill || mutation.isPending || ['pending', 'checking'].includes(reviewQuery.data?.review?.state ?? ''),
      onSelect: () => operate({ method: 'post', path: `${skillPath(skillId)}/check`,
        body: { revision: skill!.revision }, result: 'check' }) },
    { id: 'publish', label: t('publish'), priority: 80,
      disabled: !skill || mutation.isPending || reviewQuery.data?.review?.state !== 'clean',
      onSelect: () => operate({ method: 'post', path: `${skillPath(skillId)}/publish`,
        body: { revision: skill!.revision }, result: 'publish' }, () => setNotice(t('publishedNotice'))) },
    ...(skill?.publishedReleaseId ? [{ id: 'unpublish', label: t('unpublish'), priority: 20,
      onSelect: () => setWithdrawOpen(true) }] : []),
  ] : [{ id: 'new-skill', label: t('newSkill'), priority: 100, primary: true, onSelect: () => setDetailsOpen(true) },
    { id: 'import', label: t('importSkills'), priority: 50, onSelect: () => setImportOpen(true) },
    { id: 'manage-categories', label: t('manageCategories'), priority: 40, onSelect: () => setCategoriesOpen(true) }]
  const categories = categoriesQuery.items
  const rows = skillId ? pages.filter((item) => item.parentPageId === (folder?.id ?? null)).map(skillDocument)
    : library.items.map((item) => skillFolder(item.id, item.name))
  const folderQuery = skillId ? pagesQuery : library.query
  const toolbar = <ScreenHeader actions={actions} leading={<Icon name="book" />} onBack={folder || category ? backFolder
    : () => navigate(skillId ? PLATFORM_SKILLS_HOME : '/admin')}
    title={folder?.title ?? skill?.name ?? t('title')} />
  const reader = page && skill ? <KnowledgePane screen leading={<Icon name="book" />}
    onBack={() => navigate(`${skillHome}${page.parentPageId ? `?folder=${page.parentPageId}` : ''}`)}
    title={page.title === 'SKILL.md' ? skill.name : page.title} bottomActions={[
      { id: 'edit', label: t('edit'), priority: 100, primary: true, onSelect: () => go({ edit: '1' }) },
      { id: 'history', label: t('history'), priority: 70, onSelect: () => go({ history: '1' }) },
      { id: 'archive', label: t('archive'), priority: 10, onSelect: () => setArchiveOpen(true) },
      ...actions.filter((action) => action.id === 'publish' || action.id === 'check'),
    ]}>
    <article className="kb-reader my-8 w-full rounded-xl px-4 py-8 sm:px-8">
      <nav aria-label={t('location')} className="mb-5 flex flex-wrap gap-2 text-sm text-[color:var(--tx3)]">
        <button onClick={() => navigate(PLATFORM_SKILLS_HOME)} type="button">{t('title')}</button>
        <span>/</span><button onClick={() => navigate(skillHome)} type="button">{skill.name}</button>
        {pathPages.map((item) => <span key={item.id}> / <button
          onClick={() => navigate(`${skillHome}?folder=${item.id}`)} type="button">{item.title}</button></span>)}
        <span>/ {page.title}</span>
      </nav>
      {publication}
      <FormError>{error}</FormError>
      {notice ? <p className="my-4 text-sm text-[color:var(--success-text)]" role="status">{notice}</p> : null}
      <div className="mt-6"><DocumentBody canWrite={false} page={skillDocument(page)} renderLink={({ children,
        href }) => {
        const target = referencePage(href, page, pages)
        return target ? <a href={appDocumentPath(`${skillHome}/pages/${target.id}`)} onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault(); navigate(`${skillHome}/pages/${target.id}`)
        }}>{children}</a> : href && (/^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//')
          || href.startsWith('#'))
          ? <a href={href} rel="noreferrer noopener" target={href.startsWith('#') ? undefined : '_blank'}>{children}</a>
          : <span>{children}</span>
      }} /></div>
    </article>
    <div className="w-full px-4"><SkillSourceFooter source={skill.source ?? null} /></div>
    {history ? <SkillHistoryDialog error={error} onClose={() => go({ history: null })}
      page={page} pending={mutation.isPending}
      onRestore={(versionId) => operate({ method: 'post', path: `${skillPath(skillId!)}/pages/${page.id}/restore`,
        body: { versionId, revision: page.revision }, result: 'page' }, () => {
        go({ history: null }); setNotice(t('restored'))
      })} /> : null}
  </KnowledgePane> : null
  return <div className="relative flex h-full min-h-0 flex-col" data-testid="platform-skills-page">
    {(!editing || hosted) && !pageId ? <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)} open={help.open}
      wide={help.wide} rail={<HelpRail id="platform-skills-help" onClose={() => help.setOpen(false)}>
        <HelpRailSection title={t('help.guidanceTitle')}>{t('help.guidance')}</HelpRailSection>
        <HelpRailSection title={t('help.authorityTitle')}>{t('help.authority')}</HelpRailSection>
        <HelpRailSection title={t('help.publishTitle')}>{t('help.publish')}</HelpRailSection>
      </HelpRail>}>
      {toolbar}
      <div className="grid gap-3 px-[var(--page-gutter)] py-3">
        {publication}
        <div className="flex items-center gap-3"><p className="flex-1 text-sm text-[color:var(--tx2)]">
          {skill?.description ?? t('intro')}</p></div>
        <FormError>{error}</FormError>
        {notice ? <p className="text-sm text-[color:var(--success-text)]" role="status">{notice}</p> : null}
        {skillId ? <nav aria-label={t('location')} className="flex flex-wrap gap-2 text-sm text-[color:var(--tx3)]">
          <button onClick={() => go({ folder: null })} type="button">{skill?.name}</button>
          {pathPages.map((item) => <span key={item.id}> / <button
            onClick={() => go({ folder: item.id })} type="button">{item.title}</button></span>)}
        </nav> : null}
        {!skillId ? <div className="grid gap-3 sm:grid-cols-3">
          <FormField label={t('search')}><Input value={search} onChange={event =>
            go({ query: event.target.value || null, cursor: null, trail: null, page: null })} /></FormField>
          <FormField label={t('category')}><Select
            value={categoryId ?? categories.find(row => row.name === category)?.id ?? ''}
            onChange={event => go({ categoryId: event.target.value || null, category: null, cursor: null,
              trail: null, page: null })}>
            <option value="">{t('allCategories')}</option>{categories.map(row =>
              <option key={row.id} value={row.id}>{row.name}</option>)}
          </Select></FormField>
          <FormField label={t('status')}><Select value={status} onChange={event =>
            go({ status: event.target.value || null, cursor: null, trail: null, page: null })}>
            <option value="">{t('allStatuses')}</option><option value="draft">{t('draft')}</option>
            <option value="published">{t('published')}</option>
          </Select></FormField>
        </div> : null}
        {skill && reviewQuery.data?.review && !['clean', 'pending', 'checking'].includes(reviewQuery.data.review.state)
          ? <p className="text-sm text-[color:var(--tx2)]">{t(`checkHelp.${reviewQuery.data.review.state}`)}</p> : null}
        {skill ? <CatalogContentCheckDetails review={reviewQuery.data?.review}
          documentPaths={pages.filter(page => page.kind === 'document').map(page => page.path)}
          onDocument={path => {
            const target = pages.find(page => page.path === path)
            if (target) navigate(`${skillHome}/pages/${target.id}?edit=1`)
          }} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-[var(--page-gutter)]">
        <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
          query={skillId && skillQuery.isError ? skillQuery : folderQuery}>
          {() => !skillId ? library.items.length === 0 && !search && !category && !categoryId && !status
            && !library.meta?.hasMore
            ? <EmptyState title={t('emptyTitle')}
            action={<button className="admin-button admin-button-primary" onClick={() => setDetailsOpen(true)}
              type="button">{t('newSkill')}</button>}>{t('empty')}</EmptyState>
            : <SkillCatalogue rows={library.items.map(item => ({ ...item, classification: item.origin === 'nessie'
              ? 'nessie_made' as const : item.endorsed ? 'nessie_approved' as const
                : item.latestReview?.state === 'clean' ? 'checked' as const : 'public_unverified' as const }))}
              onOpen={item => navigate(`${PLATFORM_SKILLS_HOME}/${item.id}`)}
              onClear={search || category || categoryId || status ? () => go({ query: null, category: null,
                categoryId: null, status: null, cursor: null, trail: null, page: null }) : undefined}
              renderStatus={item => t(item.publishedReleaseId ? 'published' : 'draft')} /> :
            <FinderFolderColumn columnActive creatingFolder={creatingFolder} createFolderPending={mutation.isPending}
              emptyLabel={t('emptyFolder')} onCancelFolder={() => setCreatingFolder(false)}
              onOpen={(item) => skillId ? item.kind === 'folder' ? go({ folder: item.id })
                : navigate(`${skillHome}/pages/${item.id}`)
                : navigate(`${PLATFORM_SKILLS_HOME}/${item.id}`)}
              onSelect={() => undefined}
              onSubmitFolder={(title) => operate({ method: 'post', path: `${skillPath(skillId!)}/pages`,
                result: 'page', body: { kind: 'folder', title, parentPageId: folder?.id ?? null } },
              () => setCreatingFolder(false))} query={folderQuery} rows={rows} selectedIds={[]} />}
        </QueryState>
      </div>
      {!skillId ? <PageFooter><PaginationFooter maxPageSize={50}
        {...library} /></PageFooter> : null}
    </HelpRailLayout> : null}
    {pageId && (!editing || hosted) ? <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
      query={pageQuery.isError || pageQuery.isLoading ? pageQuery : skillQuery}>{() => reader}</QueryState> : null}
    <NestedStage active={editing} id={`platform-skill:editor:${skillId}:${pageId ?? 'new'}`}
      label={t('back')} onBack={closeEditor}
      priority={50} swipeable={false}>
      {editing ? <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
        query={pageId ? pageQuery : skillQuery}>{() => <PageEditor bodyFormat="markdown" createAction="save"
          draftIdentity={editorDraftIdentity}
          editorTitle={page?.kind === 'folder' ? t('editFolder') : undefined}
          errorMessage={message} submissionError={error}
          initialTitle={params.get('title') ?? 'instructions.md'} labelsEditable={false}
          locationEditable
          mode={pageId ? 'edit' : 'create'} onBack={closeEditor} onCancel={closeEditor} onSubmit={saveDocument}
          page={page ? skillDocument(page) : null} pages={pages.map(skillDocument)}
          parentPageId={page?.parentPageId ?? folder?.id ?? null}
          pending={mutation.isPending} spaceName={skill?.name ?? t('title')} />}</QueryState> : null}
    </NestedStage>
    {detailsOpen ? <SkillDetailsDialog categories={categories} errorMessage={message}
      onClose={() => setDetailsOpen(false)}
      onSave={saveDetails}
      pending={mutation.isPending} skill={skill} /> : null}
    {categoriesOpen ? <SkillCategoriesDialog categories={categories} onClose={() => setCategoriesOpen(false)} /> : null}
    {importOpen ? <SkillImportDialog onClose={() => setImportOpen(false)} /> : null}
    <ConfirmDialog cancelLabel={t('cancel')} confirmLabel={t('unpublish')}
      body={<><p>{t('withdrawWarning')}</p><FormError>{error}</FormError></>}
      onCancel={() => setWithdrawOpen(false)}
      onConfirm={() => operate({ method: 'post', path: `${skillPath(skillId!)}/unpublish`, result: 'unpublish',
        body: { revision: skill!.revision } }, () => { setWithdrawOpen(false); setNotice(t('withdrawn')) })}
      open={withdrawOpen} pending={mutation.isPending} title={t('unpublish')} />
    <ConfirmDialog cancelLabel={t('cancel')} confirmLabel={t('archive')}
      body={<><p>{t('archiveWarning')}</p><FormError>{error}</FormError></>}
      onCancel={() => setArchiveOpen(false)}
      onConfirm={() => {
        const target = page ?? folder
        if (!target) return
        operate({ method: 'patch', path: `${skillPath(skillId!)}/pages/${target.id}`, result: 'page',
          body: { status: 'archived', revision: target.revision } }, () => {
          setArchiveOpen(false); setNotice(t('archived'))
          navigate(`${skillHome}${target.parentPageId ? `?folder=${target.parentPageId}` : ''}`, { replace: true })
        })
      }} open={archiveOpen} pending={mutation.isPending} title={t('archive')} />
  </div>
}
