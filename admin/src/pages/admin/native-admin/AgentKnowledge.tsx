import { htmlToPlainText } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KnowledgeProvider, useKnowledge } from '../../../components/features/knowledge/KnowledgeProvider'
import { useKnowledgePage, useKnowledgeVersions, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { isKnowledgeHtml } from '../../../lib/knowledge-body'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { knowledgeDocumentPath } from '../../../navigation/knowledge-document-path'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../navigation/LocalBackContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'
import { EditDocument, NewDocument } from './AgentDocumentEditor'

export function AgentKnowledge({ frame, agent, documents }: AgentView) {
  const { t: agents } = useTranslation('agents')
  const { state } = useAdminList()
  const items = [...frame.items]
  const busy = documents && state(documents, agents('documents.loadFailed'), 'docs-')
  const data = documents?.data
  const space = data?.space
  const core = data?.core
  if (busy) items.push(...busy)
  else if (documents?.isPlaceholderData) items.push({ id: 'loading', kind: 'loading' })
  else if (data?.projectedCoreDocuments) {
    items.push({ id: 'info', kind: 'notice', label: agents('documents.projectedReadOnly') })
    for (const doc of data.projectedCoreDocuments) items.push({ id: doc.role, kind: 'row', label: doc.filename },
      { id: doc.role + '-body', kind: 'markdown', value: doc.markdown || agents('documents.empty') })
  } else if (!space || !space.canRead) {
    items.push({ id: 'no-docs', kind: 'empty', label: space ? agents('documents.noAccess')
      : agents('documents.homeUnavailable', { name: agent.name }) })
  } else {
    const long = core?.state === 'long' || (core?.state === 'draft_pending' && core.long)
    items.push({ id: 'guidance', kind: 'notice', label: agents(long ? 'documents.longAdvice' : 'documents.guidance') })
    return <KnowledgeProvider key={space.id} agentId={agent.id} spaceId={space.id}>
      <Workspace frame={{ ...frame, items }} spaceId={space.id} />
    </KnowledgeProvider>
  }
  return <AdminContent {...frame} items={items} />
}

function Workspace({ frame, spaceId }: { frame: AccountFrame; spaceId: string }) {
  const { t: agents } = useTranslation('agents')
  const { t: finder } = useTranslation('knowledgeFinder')
  const kb = useKnowledge()
  const items = [...frame.items]
  if (kb.spacesLoadFailed || kb.pagesLoadFailed) {
    items.push({ id: 'unavailable-docs', kind: 'notice', tone: 'danger', label: agents('documents.spaceUnavailable') },
      { id: 'retry-docs', kind: 'button', label: finder('retry'),
        run: () => void (kb.spacesLoadFailed ? kb.refetchSpaces() : kb.refetchPages()) })
  } else if (!kb.spacesLoaded || kb.pagesLoading || kb.selectedSpaceId !== spaceId) {
    items.push({ id: 'docs-loading', kind: 'loading' })
  } else if (kb.selectedSpace?.id !== spaceId) {
    items.push({ id: 'space', kind: 'empty', label: agents('documents.spaceUnavailable') })
  } else {
    const writable = kb.spacesVerified && kb.selectedSpace.canWrite
    if (!writable) items.push({ id: 'read-only', kind: 'notice', label: agents('documents.readOnly') })
    return <Directory frame={{ ...frame, items }} spaceId={spaceId} writable={writable} />
  }
  return <AdminContent {...frame} items={items} />
}

type DirectoryProps = { frame: AccountFrame; spaceId: string; writable: boolean }

function Directory({ frame, spaceId, writable }: DirectoryProps) {
  const { t } = useTranslation('knowledgeContent')
  const { t: finder, i18n } = useTranslation('knowledgeFinder')
  const kb = useKnowledge()
  const path = kb.pagePath
  const open = useOpenRoute()
  const [folder, showFolder] = useState(false)
  const [failed, setFailed] = useState(false)
  const parent = path.at(-1) ?? null
  const items = [...frame.items]
  const opened = kb.openPageId
  const back = () => kb.popTo(path.length - 1)
  const backLabel = t(path.length > 1 ? 'backToFolder' : 'backToSpace')
  useLocalBack({ active: path.length > 0, id: 'agent-documents', onBack: back, label: backLabel,
    priority: opened ? LOCAL_BACK_PRIORITY.knowledgeDocument : LOCAL_BACK_PRIORITY.knowledgeFolder })
  if (path.length) items.push({ id: 'parent', kind: 'row', label: backLabel,
    detail: path.map(id => kb.pageById(id)?.title).join(' / '), run: back })
  const url = knowledgeDocumentPath('/knowledge-base', spaceId, path)
  items.push({ id: 'documents', kind: 'row', label: opened ? t('moreDocumentActions') : finder('browse'),
    detail: kb.selectedSpace?.name, run: () => void open(url) })
  const section = useAccountSection({ ...frame, items })
  if (opened) return <Reader key={opened} frame={{ ...frame, items }}
    writable={writable} id={opened} spaceId={spaceId} />
  const children = (parent ? kb.childrenOf(parent) : kb.rootPages).filter(page => page.spaceId === spaceId)
  if (writable) {
    items.push({ id: 'create-document', kind: 'button', label: t('newDocument'), run: () => kb.openCreate(parent) },
      { id: 'new-folder', kind: 'button', label: finder('newFolder'), run: () => { setFailed(false); showFolder(true) } })
  }
  for (const page of children) {
    const isFolder = page.kind === 'folder'
    const next = [...path, page.id]
    items.push({ id: page.id, kind: 'row', label: page.title,
      detail: [isFolder && t('folder'), page.status === 'draft' && !isFolder && finder('draft'),
        new Date(page.updatedAt).toLocaleDateString(i18n.language)].filter(Boolean).join(' · '),
      run: () => isFolder ? kb.browseTo(next) : kb.openPagePath(next) })
  }
  if (!children.length) items.push({ id: 'no-items', kind: 'empty', label: finder('empty') })
  if (writable && kb.editor?.mode === 'create') {
    return <NewDocument frame={section(t('newDocument'), kb.closeEditor)} parentId={kb.editor.parentPageId} />
  }
  let sheet: AdminSheet | undefined
  if (folder && writable) {
    const close = () => { if (!kb.createFolderPending) showFolder(false) }
    const fields: AdminItem[] = [{ id: 'name', kind: 'field', label: finder('folderName'), value: '', form: 'folder' }]
    if (failed) fields.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('saveError') })
    fields.push({ id: 'create', kind: 'submit', form: 'folder', label: t('save'), primary: true,
      disabled: kb.createFolderPending, run: values => {
        if (!values.name?.trim()) { setFailed(true); return }
        void kb.createFolder(parent, values.name.trim()).then(() => showFolder(false), () => setFailed(true))
      } },
    { id: 'cancel', kind: 'button', label: t('cancel'), run: close })
    sheet = { title: finder('newFolder'), close, items: fields }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}

function bodyItem(id: string, body: string): AdminItem {
  return isKnowledgeHtml(body) ? { id, kind: 'notice', label: htmlToPlainText(body) }
    : { id, kind: 'markdown', value: body }
}

function Reader({ frame, writable, id, spaceId }: DirectoryProps & { id: string }) {
  const { t } = useTranslation('knowledgeContent')
  const { state } = useAdminList()
  const kb = useKnowledge()
  const query = useKnowledgePage(id)
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState(false)
  const items = [...frame.items]
  const section = useAccountSection({ ...frame, items })
  const page = query.data
  const pending = state(query, t('pageLoadError'), 'page-')
  if (!page || page.id !== id || page.spaceId !== spaceId || query.isPlaceholderData || page.deletedAt) {
    items.push(...(pending ?? [{ id: 'missing', kind: 'empty' as const, label: t('documentMissing') }]))
    return <AdminContent {...frame} items={items} />
  }
  const version = page.publishedReadOnly ? page.publishedVersion : page.latestVersion
  const editable = writable && !page.publishedReadOnly && page.kind === 'document'
  const core = page.documentRole === 'identity' || page.documentRole === 'working_rules'
  items.push({ id: 'doc', kind: 'row', label: page.title, detail: page.labels.join(', ') })
  if (version?.attachmentId && page.kind === 'file') {
    items.push({ id: 'file', kind: 'mailFile', fileId: version.attachmentId,
      label: page.title, mime: page.mime ?? 'application/octet-stream', sizeBytes: page.sizeBytes ?? '0' })
  } else if (version?.body && page.kind === 'document') items.push(bodyItem('contents', version.body))
  else if (page.kind === 'document') items.push({ id: 'empty', kind: 'empty', label: t('noContent') })
  if (!page.publishedReadOnly && (page.kind === 'document' || page.kind === 'file')) {
    items.push({ id: 'history', kind: 'row', label: t('versionHistory'), run: () => kb.openHistory(id) })
    if (kb.historyPageId === id) return <History frame={section(t('versionHistory'), kb.closeHistory)}
      page={page} writable={writable} />
  }
  let sheet: AdminSheet | undefined
  if (editable && (!version?.bodyRef || version.body != null)) {
    items.push({ id: 'edit', kind: 'button', label: t('editDocument'), run: () => kb.openEdit(page) })
    if (kb.editor?.mode === 'edit' && kb.editor.page.id === id) {
      return <EditDocument frame={section(t('editDocument'), kb.closeEditor)} page={page} />
    }
    if (page.status === 'draft' && version) items.push({ id: 'publish', kind: 'button', label: t('publish'),
      disabled: kb.publishPending, run: () => kb.publishPage(id, version.id, page.revision) })
    if (!core) items.push({ id: 'archive', kind: 'button', label: t('archiveDocument'), danger: true,
      run: () => { setFailed(false); setConfirm(true) } })
    if (confirm && !core) {
      const close = () => { if (!kb.archivePending) setConfirm(false) }
      const fields: AdminItem[] = [{ id: 'warning', kind: 'notice', label: t('archiveDocumentBody') }]
      if (failed) fields.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('archiveError') })
      fields.push({ id: 'confirm', kind: 'button', label: t('archiveDocument'), disabled: kb.archivePending,
        danger: true, run: () => void kb.archivePage(id).catch(() => setFailed(true)) },
      { id: 'cancel', kind: 'button', label: t('cancel'), run: close })
      sheet = { title: t('archiveConfirmTitle', { title: page.title }), close, items: fields }
    }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}

function History({ frame, writable, page }: { frame: AccountFrame; writable: boolean; page: KnowledgePageRecord }) {
  const { t, i18n } = useTranslation('knowledgeContent')
  const kb = useKnowledge()
  const query = useKnowledgeVersions(page.id)
  const { state } = useAdminList()
  const [selected, select] = useState<string>()
  const items: AdminItem[] = state(query, t('pageLoadError')) ?? []
  const versions = query.isPlaceholderData ? [] : query.data?.filter(version => version.pageId === page.id) ?? []
  if (!items.length && !versions.length) items.push({ id: 'none', kind: 'empty', label: t('noVersionsYetShort') })
  const current = versions.find(v => v.id === selected) ?? versions[0]
  for (const row of versions) items.push({ id: row.id, kind: 'row', label: t('versionNumber', { number: row.versionNumber }),
    detail: [new Date(row.createdAt).toLocaleString(i18n.language), row.changeComment].filter(Boolean).join(' · '),
    meta: current?.id === row.id ? t('selected') : undefined, run: () => select(row.id) })
  const revision = page.revision
  if (current) {
    if (current.body && page.kind === 'document') items.push(bodyItem('version', current.body))
    if (current.attachmentId && page.kind === 'file') items.push({ id: 'attachment', kind: 'mailFile',
      label: page.title, fileId: current.attachmentId, mime: page.mime ?? 'application/octet-stream', sizeBytes: '0' })
    if (writable && revision !== undefined) items.push({ id: 'restore', kind: 'button', label: t('restoreAsNewVersion'),
      disabled: kb.restorePending || current.id === page.latestVersion?.id,
      run: () => kb.restoreVersion({ pageId: page.id, versionId: current.id, revision }) })
  }
  return <AdminContent {...frame} items={items} />
}
