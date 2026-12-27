import { appDocumentPath } from '../../lib/team-path'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { PLATFORM_SKILLS_HOME, useSkillWorkspace } from '../../components/features/platform-skills/useSkillWorkspace'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { QueryState } from '../../components/shared/QueryState'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { FormError } from '../../components/shared/FormActions'
import { Pill } from '../../components/primitives/Pill'
import { Icon } from '../../components/primitives/icons'
import { HelpRail, HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { PageHelpPassages } from '../../components/shared/PageHelpPassages'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FinderFolderColumn } from '../../components/features/knowledge/finder/FinderFolderColumn'
import { KnowledgePane } from '../../components/features/knowledge/KnowledgePane'
import { DocumentBody } from '../../components/features/knowledge/DocumentBody'
import { PageEditor } from '../../components/features/knowledge/PageEditor'
import { SkillDetailsDialog } from '../../components/features/platform-skills/SkillDetailsDialog'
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
import { NestedStage, useNestedStageHosted } from '../../navigation/NestedStage'
import { skillPath } from '../../facades/platform-skills/hooks'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'

export { PLATFORM_SKILLS_HOME }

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
  const route = useParams()
  const help = useHelpRail('platform-skills')
  const { t: storeText } = useTranslation('agentStore')
  const hosted = useNestedStageHosted()
  const {
    t, navigate, skillId, pageId, params, category, categoryId, search, status, categoriesOpen, setCategoriesOpen,
    importOpen, setImportOpen, detailsOpen, setDetailsOpen, creatingFolder, setCreatingFolder, withdrawOpen,
    setWithdrawOpen, archiveOpen, setArchiveOpen, error, notice, setNotice, library, categoriesQuery, skillQuery,
    pagesQuery, pageQuery, reviewQuery, mutation, skill, pages, folder, page, editing, history, skillHome, closeEditor,
    go, message, operate, saveDetails, editorDraftIdentity, saveDocument, pathPages, backFolder, forbidden,
  } = useSkillWorkspace(route)
  if (forbidden) return <div className="flex h-full flex-col"><ScreenHeader title={t('title')} />
    <div className="p-[var(--page-gutter)]"><EmptyState title={t('deniedTitle')}>{t('denied')}</EmptyState></div></div>
  if (route.skillId && !skillId) return <div className="flex h-full flex-col"><ScreenHeader title={t('title')} />
    <div className="p-[var(--page-gutter)]"><FormError>{t('loadError')}</FormError></div></div>

  const changed = Boolean(skill?.publishedReleaseId && skill.hasUnpublishedChanges)
  const checkState = reviewQuery.data?.digest === skill?.currentDigest ? reviewQuery.data?.review?.state : undefined
  // The server decides again from the stored evidence; a blocked or oversized version stays refused there too.
  const canPublish = checkState === 'clean'
    || Boolean(skill?.endorsed && checkState && ['uncertain', 'unavailable'].includes(checkState))
  const publication = skill ? <div className="flex flex-wrap items-center gap-3">
    <Pill tone={skill.publishedReleaseId && !changed ? 'success' : 'muted'}>
      {changed ? storeText('templates.state.changes') : t(skill.publishedReleaseId ? 'published' : 'draft')}
    </Pill>
    <span className="text-sm text-[color:var(--tx2)]">
      {t(skill.publishedReleaseId ? 'publishedHelp' : 'draftHelp')}</span>
    <span className="text-sm text-[color:var(--tx2)]" role="status">{t('checkStatus', {
      status: t(`check.${checkState ?? 'notChecked'}`) })}</span>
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
      disabled: !skill || mutation.isPending || !canPublish,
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
        <PageHelpPassages topic="platformSkills" />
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
          revisionGuard={{ changed: t('conflict'), reload: t('reloadLatest'), recovered: t('recoveredText') }}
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
