import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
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
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../components/shared/HelpRail'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FinderFolderColumn } from '../../components/features/knowledge/finder/FinderFolderColumn'
import { KnowledgePane } from '../../components/features/knowledge/KnowledgePane'
import { DocumentBody } from '../../components/features/knowledge/DocumentBody'
import { PageEditor } from '../../components/features/knowledge/PageEditor'
import { SkillDetailsDialog, type SkillDetailsInput } from '../../components/features/platform-skills/SkillDetailsDialog'
import { SkillHistoryDialog } from '../../components/features/platform-skills/SkillHistoryDialog'
import { referencePage, skillDocument, skillFolder } from '../../components/features/platform-skills/document-model'
import { useLocalBack } from '../../navigation/LocalBackContext'
import { NestedStage, useNestedStageHosted } from '../../navigation/NestedStage'
import {
  skillPath, usePlatformSkills, usePlatformSkill, usePlatformSkillPages,
  usePlatformSkillPage, usePlatformSkillMutation, usePlatformSkillCategories,
  usePlatformSkillAccess, usePlatformSkillDenial,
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
  const navigate = useNavigate()
  const route = useParams()
  const parsed = route.pageId ? PlatformSkillPageParamsSchema.safeParse(route)
    : PlatformSkillIdParamsSchema.safeParse(route)
  const skillId = parsed.success ? parsed.data.skillId : undefined
  const pageId = route.pageId && parsed.success ? route.pageId : undefined
  const [params, setParams] = useSearchParams()
  const category = params.get('category')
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
  const library = usePlatformSkills(!skillId && Boolean(category) && enabled, category ?? undefined)
  const categoriesQuery = usePlatformSkillCategories(enabled)
  const skillQuery = usePlatformSkill(skillId, enabled)
  const pagesQuery = usePlatformSkillPages(skillId, enabled)
  const pageQuery = usePlatformSkillPage(skillId, pageId, enabled)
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
  const saveDetails = async (input: SkillDetailsInput) => {
    const result = await run({ method: skill ? 'patch' : 'post', result: 'skill',
      path: skill ? skillPath(skill.id) : '/api/platform-skills',
      body: skill ? { ...input, revision: skill.revision } : { ...input, slug: `skill-${crypto.randomUUID()}` },
    }) as PlatformSkill
    setDetailsOpen(false)
    if (!skill) navigate(`${PLATFORM_SKILLS_HOME}/${result.id}?edit=new&title=SKILL.md`)
    else setNotice(t('detailsSaved'))
  }
  const saveDocument = async (input: SavePageInput) => {
    const result = await run({ method: pageId ? 'patch' : 'post', result: 'page',
      path: `${skillPath(skillId!)}/pages${pageId ? `/${pageId}` : ''}`, body: {
        title: page?.kind === 'folder' || input.title.endsWith('.md') ? input.title : `${input.title}.md`,
        parentPageId: input.parentPageId ?? null,
        ...(page?.kind === 'folder' ? {} : { body: input.body ?? '', changeComment: input.changeComment ?? undefined }),
        ...(pageId ? { revision: page!.revision } : { kind: 'document' }),
      },
    }) as PlatformSkillPage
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
    <Pill tone={skill.publishedReleaseId ? 'success' : 'muted'}>{t(skill.publishedReleaseId ? 'published' : 'draft')}</Pill>
    <span className="text-sm text-[color:var(--tx2)]">
      {t(skill.publishedReleaseId ? 'publishedHelp' : 'draftHelp')}</span>
  </div> : null
  const actions: PageHeaderAction[] = skillId ? [
    { id: 'new-document', label: t('newDocument'), priority: 100, primary: true,
      onSelect: () => go({ edit: 'new', title: null }) },
    { id: 'new-folder', label: t('newFolder'), priority: 70, onSelect: () => setCreatingFolder(true) },
    ...(folder ? [{ id: 'folder-details', label: t('editFolder'), priority: 65,
      onSelect: () => navigate(`${skillHome}/pages/${folder.id}?edit=1`) },
    { id: 'archive-folder', label: t('archive'), priority: 10, onSelect: () => setArchiveOpen(true) }] : []),
    { id: 'details', label: t('details'), priority: 60, onSelect: () => setDetailsOpen(true), disabled: !skill },
    { id: 'publish', label: t('publish'), priority: 80, disabled: !skill || mutation.isPending,
      onSelect: () => operate({ method: 'post', path: `${skillPath(skillId)}/publish`,
        body: { revision: skill!.revision }, result: 'publish' }, () => setNotice(t('publishedNotice'))) },
    ...(skill?.publishedReleaseId ? [{ id: 'unpublish', label: t('unpublish'), priority: 20,
      onSelect: () => setWithdrawOpen(true) }] : []),
  ] : [{ id: 'new-skill', label: t('newSkill'), priority: 100, primary: true, onSelect: () => setDetailsOpen(true) }]
  const categories = categoriesQuery.items
  const rows = skillId ? pages.filter((item) => item.parentPageId === (folder?.id ?? null)).map(skillDocument)
    : category ? library.items.map((item) => skillFolder(item.id, item.name))
      : categories.map((item) => skillFolder(item, item))
  const folderQuery = skillId ? pagesQuery : category ? library.query : categoriesQuery.query
  const toolbar = <ScreenHeader actions={actions} leading={<Icon name="book" />} onBack={folder || category ? backFolder
    : () => navigate(skillId ? PLATFORM_SKILLS_HOME : '/admin')}
    title={folder?.title ?? skill?.name ?? category ?? t('title')} />
  const reader = page && skill ? <KnowledgePane screen leading={<Icon name="book" />}
    onBack={() => navigate(`${skillHome}${page.parentPageId ? `?folder=${page.parentPageId}` : ''}`)}
    title={page.title === 'SKILL.md' ? skill.name : page.title} bottomActions={[
      { id: 'edit', label: t('edit'), priority: 100, primary: true, onSelect: () => go({ edit: '1' }) },
      { id: 'history', label: t('history'), priority: 70, onSelect: () => go({ history: '1' }) },
      { id: 'archive', label: t('archive'), priority: 10, onSelect: () => setArchiveOpen(true) },
      ...actions.filter((action) => action.id === 'publish'),
    ]}>
    <article className="kb-reader mx-auto my-8 w-full max-w-3xl rounded-xl px-4 py-8 sm:px-8">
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
      <div className="mt-6"><DocumentBody canWrite={false} page={skillDocument(page)} renderLink={({ children, href }) => {
        const target = referencePage(href, page, pages)
        return target ? <a href={`${skillHome}/pages/${target.id}`} onClick={(event) => {
          event.preventDefault(); navigate(`${skillHome}/pages/${target.id}`)
        }}>{children}</a> : href && (/^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//') || href.startsWith('#'))
          ? <a href={href} rel="noreferrer noopener" target={href.startsWith('#') ? undefined : '_blank'}>{children}</a>
          : <span>{children}</span>
      }} /></div>
    </article>
    {history ? <SkillHistoryDialog error={error} onClose={() => go({ history: null })}
      page={page} pending={mutation.isPending}
      onRestore={(versionId) => operate({ method: 'post', path: `${skillPath(skillId!)}/pages/${page.id}/restore`,
        body: { versionId, revision: page.revision }, result: 'page' }, () => {
        go({ history: null }); setNotice(t('restored'))
      })} /> : null}
  </KnowledgePane> : null
  return <div className="relative flex h-full min-h-0 flex-col" data-testid="platform-skills-page">
    {(!editing || hosted) && !pageId ? <HelpRailLayout onClose={() => help.setOpen(false)} open={help.open}
      wide={help.wide} rail={<HelpRail id="platform-skills-help" onClose={() => help.setOpen(false)}>
        <HelpRailSection title={t('help.guidanceTitle')}>{t('help.guidance')}</HelpRailSection>
        <HelpRailSection title={t('help.authorityTitle')}>{t('help.authority')}</HelpRailSection>
        <HelpRailSection title={t('help.publishTitle')}>{t('help.publish')}</HelpRailSection>
      </HelpRail>}>
      {toolbar}
      <div className="grid gap-3 px-[var(--page-gutter)] py-3">
        {publication}
        <div className="flex items-center gap-3"><p className="flex-1 text-sm text-[color:var(--tx2)]">
          {skill?.description ?? t('intro')}</p>{!help.open ? <HelpButton onClick={() => help.setOpen(true)} /> : null}</div>
        <FormError>{error}</FormError>
        {notice ? <p className="text-sm text-[color:var(--success-text)]" role="status">{notice}</p> : null}
        {skillId ? <nav aria-label={t('location')} className="flex flex-wrap gap-2 text-sm text-[color:var(--tx3)]">
          <button onClick={() => go({ folder: null })} type="button">{skill?.name}</button>
          {pathPages.map((item) => <span key={item.id}> / <button
            onClick={() => go({ folder: item.id })} type="button">{item.title}</button></span>)}
        </nav> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-[var(--page-gutter)]">
        <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
          query={skillId && skillQuery.isError ? skillQuery : folderQuery}>
          {() => !skillId && rows.length === 0 && !(category ? library.meta?.hasMore : categoriesQuery.meta?.hasMore) ? <EmptyState title={t('emptyTitle')}
            action={<button className="admin-button admin-button-primary" onClick={() => setDetailsOpen(true)}
              type="button">{t('newSkill')}</button>}>{t('empty')}</EmptyState> :
            <FinderFolderColumn columnActive creatingFolder={creatingFolder} createFolderPending={mutation.isPending}
              emptyLabel={t('emptyFolder')} onCancelFolder={() => setCreatingFolder(false)}
              onOpen={(item) => skillId ? item.kind === 'folder' ? go({ folder: item.id })
                : navigate(`${skillHome}/pages/${item.id}`)
                : category ? navigate(`${PLATFORM_SKILLS_HOME}/${item.id}`)
                  : go({ category: item.title, cursor: null, trail: null, page: null, scope: null })}
              onSelect={() => undefined}
              onSubmitFolder={(title) => operate({ method: 'post', path: `${skillPath(skillId!)}/pages`,
                result: 'page', body: { kind: 'folder', title, parentPageId: folder?.id ?? null } },
              () => setCreatingFolder(false))} query={folderQuery} rows={rows} selectedIds={[]} />}
        </QueryState>
      </div>
      {!skillId ? <PageFooter><PaginationFooter maxPageSize={50}
        {...(category ? library : categoriesQuery)} /></PageFooter> : null}
    </HelpRailLayout> : null}
    {pageId && (!editing || hosted) ? <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
      query={pageQuery.isError || pageQuery.isLoading ? pageQuery : skillQuery}>{() => reader}</QueryState> : null}
    <NestedStage active={editing} id={`platform-skill:editor:${skillId}:${pageId ?? 'new'}`}
      label={t('back')} onBack={closeEditor}
      priority={50} swipeable={false}>
      {editing ? <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
        query={pageId ? pageQuery : skillQuery}>{() => <PageEditor bodyFormat="markdown" createAction="save"
          draftIdentity={`platform-skill:${skillId}:${pageId ?? folder?.id ?? 'new'}`}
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
