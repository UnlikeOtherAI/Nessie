import { draftFieldLabels, draftTabLabels, draftAmountLabels } from './labels'
import { DraftEvidence } from './DraftEvidence'
import { DraftInitialParty } from './DraftInitialParty'
import { useDraftValidation } from './useDraftValidation'
import { DraftPreviousWords } from './DraftPreviousWords'
import { useState, type ReactNode } from 'react'
import type { FinanceDraftRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useDraftEditor } from '../../../../facades/finance-drafts/useDraftEditor'
import { buildDraftContent, fieldText, replaceParty, type DraftBuffer } from '../../../../facades/finance-drafts/model'
import { draftFailure } from '../../../../facades/finance-drafts/reads'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { TabBar } from '../../../primitives/TabBar'
import { Icon } from '../../../primitives/icons'
import { DraftAddress, DraftCommercial, DraftTextField } from './DraftFields'
import { DraftLines } from './DraftLines'
import { DraftParty } from './DraftParty'
import { FinanceDraftClientPicker } from './FinanceDraftClientPicker'
import { FinanceDraftState } from './FinanceDraftState'

const tabs = ['parties', 'document', 'lines', 'files'] as const
export const FinanceDraftEditor = ({ id, renderIssueAction }: { id: string;
  renderIssueAction?: (record: FinanceDraftRecord) => ReactNode }) => {
  const { t } = useTranslation('finance')
  const editor = useDraftEditor(id)
  const { draft } = editor
  const buffer = draft.draft
  const [tab, setTab] = useTabParam('tab', tabs, 'parties')
  const [picking, setPicking] = useState<'billTo' | 'payer' | 'deliveryContact' | null>(null)
  const [showPrevious, setShowPrevious] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [localError, setLocalError] = useState(false)
  const open = useOpenRoute()
  const disabled = !editor.canEdit || editor.state === 'gone' || editor.state === 'conflict'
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
  const newIntent = buffer.isNew && buffer.revision === 0 && draftFailure(editor.record.error) === 'notFound'
  const failure = editor.capabilities.isError ? draftFailure(editor.capabilities.error)
    : !editor.capabilities.data ? 'pending' : editor.record.isError && !newIntent && !buffer.attempt ? draftFailure(editor.record.error)
      : !editor.active ? 'pending' : null
  const pending = Boolean(buffer.attempt)
  const knownGone = editor.state === 'gone' || draftFailure(editor.record.error) === 'gone'
  const accepted = editor.record.data ?? editor.latest
  const content = buildDraftContent(buffer)
  const changed = content && JSON.stringify(content) !== JSON.stringify(accepted?.content)
  const status = knownGone ? 'gone' : editor.storageFailure ? 'storage' : editor.recoveryOnly ? draftFailure(editor.record.error) : pending ? editor.state || 'unknown' : editor.state && editor.state !== 'saved' ? editor.state
    : !editor.valid && buffer.base ? 'invalid' : changed || !buffer.base ? 'local' : 'saved'
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-draft-editor>
    <ScreenHeader title={t('drafts.editorTitle')} wrapTitle leading={<Icon name="fileText" size="lg" />}
      onBack={() => { void open('/finance/live/drafts') }} actions={editor.active && editor.capabilities.data?.actions.revoke
        && buffer.revision > 0 && !pending && editor.state !== 'gone' ? [{ id: 'draft-actions', kind: 'menu',
          label: t('drafts.actions'), priority: 10, items: [{ id: 'delete-draft', label: t('drafts.delete'),
            onSelect: () => { void cover().then(() => setDeleting(true)).catch(() => setLocalError(true)) } }],
        }] : []} />
    <PageBody>
      {knownGone ? <div className="grid gap-4"><FinanceDraftState state="gone" />
        <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={() => { void open('/finance/live/drafts') }}>{t('drafts.backToDrafts')}</button>
      </div> : failure ? <FinanceDraftState state={failure} retry={editor.capabilities.refetch} /> : <div
        className="grid min-w-0 gap-6" data-nessie-private onBlur={validation.review}>
        <p>{t(editor.canEdit ? 'drafts.intro' : 'drafts.readOnlyIntro')}</p>
        <FinanceDraftState state={status} />
        {accepted && !changed && status === 'saved' && !pending && !editor.recoveryOnly
          && !editor.storageFailure && !localError && editor.record.canUse()
          ? renderIssueAction?.(accepted) : null}
        {status === 'invalid' ? <button type="button"
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={validation.firstError}>{t('drafts.firstError')}</button> : null}
        {validation.errors[''] ? <p role="alert">{validation.errors['']}</p> : null}
        {editor.canEdit === false && !editor.recoveryOnly ? <p>{t('drafts.viewOnly')}</p> : null}
        {localError ? <FinanceDraftState state="storage" /> : null}
        {localError || editor.storageFailure ? <button type="button" disabled={editor.busy}
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start" onClick={() => {
            void (localError ? cover() : editor.retryStorage()).catch(() => setLocalError(true))
          }}>{t('drafts.retryStorage')}</button> : null}
        {pending && !editor.storageFailure && !localError ? <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" disabled={editor.busy} type="button"
            onClick={() => { void editor.check() }}>{t('drafts.check')}</button>
          {editor.state === 'retry' && editor.canEdit ? <button type="button" disabled={editor.busy}
            className="admin-button admin-button-secondary admin-button-wrap min-h-11" onClick={() => { void editor.retry() }}>
            {t('drafts.retryExact')}</button> : null}
        </div> : null}
        {!editor.recoveryOnly && editor.state === 'conflict' && editor.latest ? <Section title={t('drafts.currentSaved')}>
          <p className="break-words">{editor.latest.content.billTo.commercial.legalName?.value ?? t('drafts.unnamed')}</p>
          {editor.latest.preview ? <p>{editor.latest.preview.currency} {editor.latest.preview.grossAmount}</p> : null}
          <p>{t('drafts.mergeHint')}</p>
          <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
            onClick={() => { void editor.continueCurrent() }}>{t('drafts.continueCurrent')}</button>
          <DraftPreviousWords buffer={buffer} />
        </Section> : null}
        {!editor.recoveryOnly && editor.previousWords.length > 0 ? <><button type="button" aria-expanded={showPrevious}
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={() => setShowPrevious(value => !value)}>{t('drafts.previousWords')}</button>
          {showPrevious ? editor.previousWords.map((previous, index) =>
            <DraftPreviousWords buffer={previous} key={index} />) : null}</> : null}
        {!editor.recoveryOnly && !buffer.base && buffer.clientIntent ? <DraftInitialParty
          reference={buffer.clientIntent} onSelect={client => {
          if (editor.canEdit) draft.setDraft(current => current.base ? current : { ...replaceParty(current, 'billTo',
            { role: client.role, reference: client.reference, commercial: {} }), clientIntent: null })
        }} /> : null}
        {!editor.recoveryOnly && editor.state !== 'gone' ? <>
          <TabBar ariaLabel={t('drafts.editorTitle')} items={tabs.map(value => ({ value, label: t(draftTabLabels[value]) }))}
            value={tab} onChange={setTab} touchTarget />
          {tab === 'parties' ? <div className="grid min-w-0 gap-8">
            {(['billTo', 'payer', 'deliveryContact'] as const).map(slot => <DraftParty {...fields} key={slot} slot={slot}
              copy={copy} choose={() => choose(slot)} remove={slot === 'billTo' ? undefined
                : () => update(current => replaceParty(current, slot, null))} />)}
            {buffer.base ? <Section title={t('drafts.serviceLocation')} description={t('drafts.serviceHint')}>
              <DraftAddress {...fields} owner="serviceLocation" /></Section> : null}
          </div> : tab === 'document' && buffer.base ? <div className="grid gap-8">
            <Section title={t('drafts.document')}><div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <FormField label={t('drafts.fields.currency')} id={validation.fieldId('currency')} error={validation.errors.currency}><Select disabled={disabled}
                value={fieldText(buffer, 'currency')} onChange={event => change('currency', event.target.value)}>
                <option value="">{t('drafts.currencyMissing')}</option>
                {['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'].map(code => <option key={code} value={code}>{code}</option>)}
              </Select></FormField>
              {(['issueDate', 'dueDate', 'terms'] as const).map(key => <DraftTextField {...fields} key={key} path={key}
                label={t(draftFieldLabels[key])} />)}
            </div></Section>
            <DraftCommercial {...fields} owner="issuerIntent" title={t('drafts.issuer')} />
          </div> : tab === 'lines' && buffer.base ? <>
            <DraftLines buffer={buffer} disabled={disabled} errors={validation.errors} fieldId={validation.fieldId}
              change={lines => update(current => ({ ...current, lines }))} />
            {accepted?.preview ? <Section title={t('drafts.acceptedPreview')} description={t('drafts.previewHint')}>
              <dl className="grid gap-2">{(['netAmount', 'taxAmount', 'grossAmount'] as const).map(key => <div key={key}
                className="flex flex-wrap justify-between gap-3"><dt>{t(draftAmountLabels[key])}</dt>
                <dd>{accepted.preview!.currency} {accepted.preview![key]}</dd></div>)}</dl>
            </Section> : null}
          </> : tab === 'files' ? <DraftEvidence draftId={id} files={buffer.base?.evidence ?? []} disabled={disabled || !buffer.base}
            savedIds={editor.record.data?.content.evidence.map(file => file.attachmentId) ?? []} beforeCover={cover}
            onChange={evidence => update(current => current.base
              ? { ...current, base: { ...current.base, evidence } } : current)} /> : <p>{t('drafts.chooseFirst')}</p>}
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
