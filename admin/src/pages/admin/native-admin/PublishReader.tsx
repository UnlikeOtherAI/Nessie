import { AGENT_STORE_LIMITS, isEditableAgentListingVersion,
  type AgentStoreListingFields, type AgentStoreVersionDetail, type AgentStoreVersionItem } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutosave } from '../../../hooks/useAutosave'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { diffChanged, lineDiff, type DiffLine } from '../../../lib/line-diff'
import { agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { listingProblems } from '../../../components/features/agent-store/publish/publish-view'
import { usePublishItem } from '../../../components/features/agent-store/publish/usePublishItem'
import { AdminContent, useAdminList } from './AdminContent'
import { usePublishListing } from './PublishListing'
import { useStoreFindings } from './StoreFindings'

type View = 'prepared' | 'changes'
type Props = AdminPublisher & {
  title: string; items: AdminItem[]; version: AgentStoreVersionDetail; item: AgentStoreVersionItem
  show: View; selectShow: (view: View) => void; close: () => void
}

export function PublishReader({ version, item, show, selectShow, close, ...screen }: Props) {
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const [listing, editListing] = useState<AgentStoreListingFields | null>(null)
  const [epoch, advance] = useState(0)
  const { t, detail, actions, draft, setDraft, error, setError, restartOpen, setRestartOpen, isListing, busy,
    text, source, findings, removed, fail, patch, editError, setEditError, autosave, startEditing, content } =
    usePublishItem(version, item, () => editListing(version.listing))
  const { fields, status } = usePublishListing()
  const report = useStoreFindings()
  const editable = isEditableAgentListingVersion(version.status)
  const listingSave = useAutosave<{ listing: AgentStoreListingFields }>(
    change => actions.patchVersion.mutateAsync(change))
  const body: AdminItem[] = []
  const title = isListing ? t('publish.listingItemTitle') : item.title
  const sheet = (name = title, dismiss = close) => <AdminContent {...screen}
    sheet={{ title: name, items: body, close: dismiss }} />
  const done = () => {
    listingSave.flush()
    autosave.flush()
    if (listingSave.state === 'failed' || autosave.state === 'failed') return
    editListing(null)
    setDraft(null)
    advance(current => current + 1)
  }
  const doneButton: AdminItem = { id: 'done', kind: 'button', label: t('publish.doneEditing'), run: done,
    disabled: busy || actions.patchVersion.isPending }
  if (editable && listing) {
    const problems = listingProblems(listing, version.number)
    const controls = fields('edit-' + epoch, listing, version.number, problems, next => {
      editListing(next)
      if (!listingProblems(next, version.number).length) listingSave.saveAfterRest({ listing: next })
    })
    const cause = listingSave.error ? agentStoreErrorMessage(listingSave.error, t, t('publish.saveError')) : null
    body.push(...controls.items, ...status(listingSave, cause),
      { ...doneButton, disabled: !!problems.length || doneButton.disabled })
    return sheet(t('publish.editListingTitle'), done)
  }
  if (editable && draft !== null) {
    const id = 'draft-' + epoch
    body.push({ id, kind: 'area', form: 'prepared', value: draft, limit: AGENT_STORE_LIMITS.itemChars,
      label: t('publish.editLabel'), run: values => {
        const next = values[id] ?? ''
        setDraft(next)
        setEditError(null)
        autosave.saveAfterRest({ preparedText: next })
      } }, ...status(autosave, editError), doneButton)
    return sheet(title, done)
  }
  if (error) body.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  if (editable && item.included && !isListing && restartOpen) {
    const cancel = () => { if (!busy) setRestartOpen(false) }
    body.push({ id: 'warning', kind: 'notice', tone: 'warning', label: t('publish.startAgainBody') },
      { id: 'confirm', kind: 'button', disabled: busy, label: t('publish.startAgain'),
        run: () => patch({ restart: true }, () => { report.reset(); setRestartOpen(false) }) },
      { id: 'cancel', kind: 'button', disabled: busy, label: common('cancel'), run: cancel })
    return sheet(t('publish.startAgainTitle'), cancel)
  }
  if (!item.included) body.push({ id: 'excluded', kind: 'notice', label: t('publish.excludedLine') })
  else if (item.state === 'unprepared') body.push({ id: 'unprepared', kind: 'notice', tone: 'danger',
    label: t('publish.unpreparedLine') })
  if (!content || detail.isError) {
    body.push(...(state(detail, t('publish.itemLoadError')) ?? [{ id: 'loading', kind: 'loading' } as const]))
  } else {
    if (item.included && findings.length) {
      body.push(...report.rows(findings, text, editable ? {
        busy, edit: startEditing, exclude: item.canExclude ? () => patch({ included: false }) : undefined,
        decide: (findingId, keep) => {
          setError(null)
          actions.decideFinding.mutate({ findingId, itemId: item.id, keep }, { onError: fail })
        },
      } : undefined))
    } else if (item.included && item.state === 'checked') {
      body.push({ id: 'clean', kind: 'notice', label: t('publish.noFindings') })
    }
    if (removed || item.edited) body.push({ id: 'note', kind: 'notice',
      label: [removed && t('publish.removedLine', { count: removed }), item.edited && t('publish.editedLine')]
        .filter(Boolean).join(' ') })
    if (source !== null && !isListing) body.push({ id: 'show', kind: 'tabs', label: t('publish.showLabel'),
      selected: show, choices: [
        { id: 'prepared', label: t('publish.showPrepared'), run: () => selectShow('prepared') },
        { id: 'changes', label: t('publish.showChanges'), run: () => selectShow('changes') },
      ] })
    const code = (value: string, diff?: DiffLine[]) => body.push({ id: 'text', kind: 'code', label: title, value, diff,
      copy: common('copy'), copied: common('copied') })
    if (show === 'changes' && source !== null && !isListing) {
      const lines = lineDiff(source, text)
      body.push({ id: 'private', kind: 'notice', label: t('publish.onlyYou') })
      if (diffChanged(lines)) code(lines.map(line =>
        (line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  ') + line.text).join('\n'), lines)
      else body.push({ id: 'unchanged', kind: 'notice', label: t('publish.noChanges') })
    } else code(text)
  }
  if (editable) {
    if (item.included) body.push({ id: 'edit', kind: 'button', disabled: busy || !content || detail.isError,
      label: t(isListing ? 'publish.editListing' : 'publish.edit'), run: startEditing })
    if (item.canExclude) body.push({ id: 'include', kind: 'button', disabled: busy,
      label: t(item.included ? 'publish.leaveOut' : 'publish.putBack'), run: () => patch({ included: !item.included }) })
    if (source !== null && !isListing && item.included) body.push({ id: 'restart', kind: 'button', disabled: busy,
      label: t('publish.startAgain'), run: () => setRestartOpen(true) })
  }
  body.push({ id: 'close', kind: 'button', label: t('publish.close'), run: close })
  return sheet()
}
