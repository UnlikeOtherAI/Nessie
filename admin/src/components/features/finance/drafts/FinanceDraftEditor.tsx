import { useDraftValidation } from './useDraftValidation'
import { useState, type ReactNode } from 'react'
import type { FinanceDraftRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useDraftEditor } from '../../../../facades/finance-drafts/useDraftEditor'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { replaceParty, type DraftBuffer } from '../../../../facades/finance-drafts/model'
import { draftFailure } from '../../../../facades/finance-drafts/reads'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { draftDocumentFields, draftEditorPresentation, draftTabs, type DraftSlot } from '../../../../facades/finance-drafts/editor-presentation'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { TabBar } from '../../../primitives/TabBar'
import { Icon } from '../../../primitives/icons'
import { DraftAddress, DraftCommercial, DraftEvidence, DraftInitialParty, DraftPreviousWords } from './DraftFields'
import { DraftLines } from './DraftLines'
import { DraftParty } from './DraftParty'
import { FinanceDraftClientPicker } from './FinanceDraftClientPicker'
import { FinanceDraftState } from './FinanceDraftState'

const FinanceDraftEditorInner = ({ id, renderIssueAction }: { id: string;
  renderIssueAction?: (record: FinanceDraftRecord) => ReactNode }) => {
  const { t } = useTranslation('finance')
  const editor = useDraftEditor(id)
  const { draft } = editor
  const buffer = draft.draft
  const [tab, setTab] = useTabParam('tab', draftTabs, 'parties')
  const [picking, setPicking] = useState<DraftSlot | null>(null)
  const [showPrevious, setShowPrevious] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [localError, setLocalError] = useState(false)
  const open = useOpenRoute()
  const { activeEntityId, entitySelectionInvalid } = useActiveFinanceEntity()
  const entityPath = (path: string) => withFinanceEntityParam(path, activeEntityId, entitySelectionInvalid)
  const accepted = editor.record.data ?? editor.latest
  const model = draftEditorPresentation({
    buffer, tab, active: editor.active, canEdit: editor.canEdit,
    canRevoke: Boolean(editor.capabilities.data?.actions.revoke),
    recoveryOnly: editor.recoveryOnly, state: editor.state, valid: editor.valid, busy: editor.busy,
    storageFailure: Boolean(editor.storageFailure), localError, canUseRecord: editor.record.canUse(),
    capabilityState: editor.capabilities.isError ? 'error' : editor.capabilities.data ? 'ready' : 'pending',
    capabilityFailure: draftFailure(editor.capabilities.error),
    recordState: editor.record.isError ? 'error' : 'ready', recordFailure: draftFailure(editor.record.error),
    accepted, latest: editor.latest, previousCount: editor.previousWords.length,
    previousExpanded: showPrevious, canRenderIssue: Boolean(renderIssueAction),
  }, t)
  const { disabled } = model
  const update = (change: (value: DraftBuffer) => DraftBuffer) => {
    if (!disabled) draft.setDraft(change)
  }
  const change = (path: string, value: string) => update(current => ({ ...current,
    edits: { ...current.edits, [path]: value } }))
  const validation = useDraftValidation(buffer, editor.active && !editor.recoveryOnly, tab, setTab)
  const fields = { buffer, disabled, change, errors: validation.errors, fieldId: validation.fieldId }
  const cover = async () => { await draft.flush({ requireLocal: true }); setLocalError(false) }
  const choose = (slot: typeof picking) => {
    if (disabled) return
    void cover().then(() => { if (editor.canEdit) setPicking(slot) }).catch(() => setLocalError(true))
  }
  const copy = (path: string, value: unknown) => update(current => {
    if (!current.base) return current
    const base = structuredClone(current.base)
    const parts = path.split('.'); const last = parts.pop()!
    let owner = base as unknown as Record<string, unknown>
    for (const key of parts) owner = owner[key] as Record<string, unknown>
    owner[last] = value
    const edits = { ...current.edits }; delete edits[path]
    return { ...current, base, edits }
  })
  const { failure, knownGone, remove, conflict, previous, preview } = model
  const document = draftDocumentFields(fields, t)
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-draft-editor>
    <ScreenHeader title={model.title} wrapTitle leading={<Icon name="fileText" size="lg" />}
      onBack={() => { void open(entityPath(model.back.path)) }} actions={remove ? [{ id: 'draft-actions', kind: 'menu',
        label: remove.menuLabel, priority: 10, items: [{ id: remove.action.id, label: remove.action.label,
          onSelect: () => { void cover().then(() => setDeleting(true)).catch(() => setLocalError(true)) } }],
      }] : []} />
    <PageBody>
      {knownGone ? <div className="grid gap-4"><FinanceDraftState state="gone" />
        <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={() => { void open(entityPath(model.back.path)) }}>{model.back.label}</button>
      </div> : failure ? <FinanceDraftState state={failure} retry={editor.capabilities.refetch} /> : <div
        className="grid min-w-0 gap-6" data-nessie-private onBlur={validation.review}>
        <p>{model.intro}</p>
        <FinanceDraftState state={model.status} />
        {model.issueAvailable && accepted ? renderIssueAction?.(accepted) : null}
        {model.firstError ? <button type="button"
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={validation.firstError}>{model.firstError.label}</button> : null}
        {validation.errors[''] ? <p role="alert">{validation.errors['']}</p> : null}
        {model.viewOnly ? <p>{model.viewOnly}</p> : null}
        {model.localError ? <FinanceDraftState state="storage" /> : null}
        {model.retryStorage ? <button type="button" disabled={model.retryStorage.disabled}
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start" onClick={() => {
            void (localError ? cover() : editor.retryStorage()).catch(() => setLocalError(true))
          }}>{model.retryStorage.label}</button> : null}
        {model.recovery ? <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-secondary admin-button-wrap min-h-11"
            disabled={model.recovery.check.disabled} type="button" onClick={() => { void editor.check() }}>{model.recovery.check.label}</button>
          {model.recovery.retry ? <button type="button" disabled={model.recovery.retry.disabled}
            className="admin-button admin-button-secondary admin-button-wrap min-h-11" onClick={() => { void editor.retry() }}>
            {model.recovery.retry.label}</button> : null}
        </div> : null}
        {conflict ? <Section title={conflict.title}>
          <p className="break-words">{conflict.name}</p>
          {conflict.total ? <p>{conflict.total}</p> : null}
          <p>{conflict.hint}</p>
          <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
            onClick={() => { void editor.continueCurrent() }}>{conflict.continue.label}</button>
          <DraftPreviousWords buffer={buffer} />
        </Section> : null}
        {previous ? <><button type="button" aria-expanded={previous.expanded}
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={() => setShowPrevious(value => !value)}>{previous.label}</button>
          {previous.expanded ? editor.previousWords.map((previous, index) =>
            <DraftPreviousWords buffer={previous} key={index} />) : null}</> : null}
        {model.suggestClient && buffer.clientIntent ? <DraftInitialParty
          reference={buffer.clientIntent} onSelect={client => {
          if (editor.canEdit) draft.setDraft(current => current.base ? current : { ...replaceParty(current, 'billTo',
            { role: client.role, reference: client.reference, commercial: {} }), clientIntent: null })
        }} /> : null}
        {model.editor ? <>
          <TabBar ariaLabel={model.title} items={model.editor.tabs}
            value={model.editor.tab} onChange={setTab} touchTarget />
          {tab === 'parties' ? <div className="grid min-w-0 gap-8">
            {(['billTo', 'payer', 'deliveryContact'] as const).map(slot => <DraftParty {...fields} key={slot} slot={slot}
              copy={copy} choose={() => choose(slot)} remove={slot === 'billTo' ? undefined
                : () => update(current => replaceParty(current, slot, null))} />)}
            {buffer.base ? <Section title={t('drafts.serviceLocation')} description={t('drafts.serviceHint')}>
              <DraftAddress {...fields} owner="serviceLocation" /></Section> : null}
          </div> : tab === 'document' && buffer.base ? <div className="grid gap-8">
            <Section title={document.title}><div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {document.fields.map(field => <FinanceFieldControl key={field.id} field={field}
                id={validation.fieldId(field.id)} change={change} />)}
            </div></Section>
            <DraftCommercial {...fields} owner="issuerIntent" title={document.issuerTitle} />
          </div> : tab === 'lines' && buffer.base ? <>
            <DraftLines buffer={buffer} disabled={disabled} errors={validation.errors} fieldId={validation.fieldId}
              change={lines => update(current => ({ ...current, lines }))} />
            {preview ? <Section title={preview.title} description={preview.description}>
              <dl className="grid gap-2">{preview.facts.map(fact => <div key={fact.label}
                className="flex flex-wrap justify-between gap-3"><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
            </Section> : null}
          </> : tab === 'files' ? <DraftEvidence draftId={id} files={buffer.base?.evidence ?? []} disabled={disabled || !buffer.base}
            savedIds={editor.record.data?.content.evidence.map(file => file.attachmentId) ?? []} beforeCover={cover}
            onChange={evidence => update(current => current.base
              ? { ...current, base: { ...current.base, evidence } } : current)} /> : <p>{model.editor.missing}</p>}
        </> : null}
      </div>}
    </PageBody>
    {picking && editor.active ? <FinanceDraftClientPicker slot={picking} personOnly={picking === 'deliveryContact'}
      beforeCover={cover} onClose={() => setPicking(null)} onSelect={client => {
        if (!editor.canEdit || (picking === 'deliveryContact' && client.role !== 'person')) return
        draft.setDraft(current => replaceParty(current, picking,
          { role: client.role, reference: client.reference, commercial: {} }))
        setPicking(null)
      }} /> : null}
    {deleting && editor.active ? <ConfirmDialog open destructive title={t('drafts.deleteTitle')}
      body={t('drafts.deleteBody')} cancelLabel={t('drafts.cancel')} confirmLabel={t('drafts.delete')}
      pending={editor.busy} onCancel={() => setDeleting(false)}
      onConfirm={() => { setDeleting(false); void editor.remove() }} /> : null}
  </div>
}

export const FinanceDraftEditor = ({ id, renderIssueAction }: { id: string;
  renderIssueAction?: (record: FinanceDraftRecord) => ReactNode }) => {
  const { activeEntityId, entitySelectionInvalid } = useActiveFinanceEntity()
  return (
    <FinanceDraftEditorInner
      key={`${id}:${entitySelectionInvalid ? 'invalid' : (activeEntityId ?? 'default')}`}
      id={id}
      renderIssueAction={renderIssueAction}
    />
  )
}
