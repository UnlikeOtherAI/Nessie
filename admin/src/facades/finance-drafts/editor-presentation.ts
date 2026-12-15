import type { FinanceDraftRecord } from '@nessie/schemas'
import { financeAction, financeDestination, financeField, type FinanceField, type FinanceText } from '../finance-presentation'
import { addressFields, buildDraftContent, commercialFields, fieldText, lineBuffer, pathValue,
  type DraftBuffer } from './model'
import { draftAmountLabels, draftFieldLabels, draftPartyHintLabels, draftPartyLabels, draftReadOnlyPartyHintLabels,
  draftTabLabels, draftTaxLabels } from './labels'

export const draftTabs = ['parties', 'document', 'lines', 'files'] as const
export type DraftTab = typeof draftTabs[number]
export type DraftSlot = 'billTo' | 'payer' | 'deliveryContact'
type FieldState = { buffer: DraftBuffer; disabled: boolean; errors?: Record<string, string>; previousCopy?: boolean }

export function draftTextField({ buffer, disabled, errors }: FieldState, path: string, label: string, t: FinanceText) {
  const source = pathValue(buffer.base, path)
  const kind = source && typeof source === 'object' && 'source' in source
    ? (source.source as { kind: string }).kind : 'entered'
  const provenance = Object.hasOwn(buffer.edits, path) ? 'entered' : kind
  const hints = [path.endsWith('.countryCode') ? t('drafts.countryHint')
    : !disabled && path.endsWith('.legalName') ? t('drafts.nameHint') : null,
  provenance === 'crm' ? t('drafts.provenance.crm') : provenance === 'file' ? t('drafts.provenance.file') : null]
  return financeField(path, label, fieldText(buffer, path), {
    control: path === 'issueDate' || path === 'dueDate' ? 'calendar' : 'text',
    input: path === 'terms' ? 'multiline' : undefined,
    disabled, error: errors?.[path], hint: hints.filter(Boolean).join(' ') || undefined,
  })
}

export function draftAddressFields(state: FieldState, owner: string, t: FinanceText) {
  const address = pathValue(state.buffer.base, owner + '.address') as { lines?: { value: string }[] } | null
  return addressFields.map(key => {
    const path = owner + '.address.' + key
    const label = t(draftFieldLabels[key])
    const line = key === 'line1' ? 0 : key === 'line2' ? 1 : null
    if (line === null) return draftTextField(state, path, label, t)
    return financeField(path, label, state.buffer.edits[path] ?? address?.lines?.[line]?.value ?? '',
      { disabled: state.disabled, error: state.errors?.[path] })
  })
}

export function draftCommercialFields(state: FieldState, owner: string, t: FinanceText) {
  return {
    fields: commercialFields.map(key => {
      const label = key === 'legalName' && owner !== 'issuerIntent'
        ? state.previousCopy ? 'drafts.nameInUnsavedChanges' : 'drafts.nameOnDraft' : draftFieldLabels[key]
      return draftTextField(state, owner + '.' + key, t(label), t)
    }),
    address: draftAddressFields(state, owner, t),
  }
}

export function draftDocumentFields(state: FieldState, t: FinanceText) {
  const currency = draftTextField(state, 'currency', t(draftFieldLabels.currency), t)
  return {
    title: t('drafts.document'),
    fields: [{ ...currency, control: 'choice' as const, options: [
      { id: '', label: t('drafts.currencyMissing') },
      ...['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'].map(id => ({ id, label: id })),
    ] }, ...(['issueDate', 'dueDate', 'terms'] as const).map(id => draftTextField(state, id, t(draftFieldLabels[id]), t))],
    issuerTitle: t('drafts.issuer'),
  }
}

const choiceKey = { billTo: 'drafts.chooseBillTo', payer: 'drafts.choosePayer',
  deliveryContact: 'drafts.chooseDeliveryContact' } as const
export function draftPartyPresentation(state: FieldState, slot: DraftSlot, t: FinanceText) {
  const linked = Boolean(state.buffer.base?.[slot])
  return {
    title: t(draftPartyLabels[slot]),
    description: t(state.disabled ? draftReadOnlyPartyHintLabels[slot] : draftPartyHintLabels[slot]),
    choose: state.disabled ? null : financeAction('choose', t(choiceKey[slot])),
    remove: linked && !state.disabled && slot !== 'billTo' ? financeAction('remove', t('drafts.clearParty')) : null,
    fields: linked && slot === 'deliveryContact' ? (['name', 'email', 'phone'] as const).map(key =>
      draftTextField(state, 'deliveryContact.' + key, t(draftFieldLabels[key]), t)) : [],
    acceptedTitle: t('drafts.acceptedFields'), missing: t('drafts.noParty'),
  }
}

export const draftLines = (buffer: DraftBuffer) => buffer.lines ?? buffer.base?.lines.map(lineBuffer) ?? []

export function draftLinesPresentation({ buffer, disabled, errors }: FieldState, t: FinanceText) {
  const lines = draftLines(buffer)
  return {
    title: t('drafts.lines'), description: t('drafts.moneyHint'),
    add: !disabled && lines.length < 1000 ? financeAction('addLine', t('drafts.addLine')) : null,
    rows: lines.map((line, index) => {
      const field = <Id extends string>(id: Id, label: string, value: string, control: FinanceField['control']) =>
        financeField(id, label, value, { control, disabled, error: errors?.['lines.' + index + '.' + id] })
      return {
        id: line.id, index, title: t('drafts.line', { number: index + 1 }),
        remove: disabled ? null : financeAction('removeLine', t('drafts.removeLine')),
        fields: (['description', 'quantity', 'unitPrice', 'discountPercent'] as const).map(id =>
          field(id, t(draftFieldLabels[id]), line[id], id === 'description' ? 'text' : 'decimal')),
        mode: { ...field('mode', t('drafts.fields.tax'), line.mode, 'choice'),
          options: (['', 'none', 'exclusive', 'inclusive'] as const).map(id => ({
            id, label: t(draftTaxLabels[id || 'choose']),
          })) },
        tax: line.mode === 'inclusive' || line.mode === 'exclusive' ? {
          components: line.components.map((component, index) => ({ id: component.id, index,
            field: field('components.' + index + '.rate', t('drafts.fields.rate', { number: index + 1 }),
              component.rate, 'decimal'),
            remove: disabled ? null : financeAction('removeTax', t('drafts.removeTax')),
          })),
          add: !disabled && line.mode === 'exclusive' && line.components.length < 10
            ? financeAction('addTax', t('drafts.addTax')) : null,
        } : null,
      }
    }),
  }
}

export function draftEditorPresentation(input: {
  buffer: DraftBuffer; tab: DraftTab; canRevoke: boolean; active: boolean; canEdit: boolean | undefined
  recoveryOnly: boolean; state: string; valid: boolean; busy: boolean; storageFailure: boolean; localError: boolean
  capabilityState: 'pending' | 'ready' | 'error'; capabilityFailure: string
  recordState: 'ready' | 'error'; recordFailure: string; canUseRecord: boolean
  accepted: FinanceDraftRecord | null; latest: FinanceDraftRecord | null
  previousCount: number; previousExpanded: boolean
  canRenderIssue: boolean
}, t: FinanceText) {
  const { buffer, state, accepted, latest, recoveryOnly, busy, storageFailure, localError } = input
  const { recordFailure, canEdit } = input
  const pending = Boolean(buffer.attempt)
  const knownGone = state === 'gone' || recordFailure === 'gone'
  const isNew = buffer.isNew && buffer.revision === 0 && recordFailure === 'notFound'
  const failure = input.capabilityState === 'error' ? input.capabilityFailure
    : input.capabilityState === 'pending' ? 'pending'
      : input.recordState === 'error' && !isNew && !pending ? recordFailure : !input.active ? 'pending' : null
  const content = buildDraftContent(buffer)
  const changed = Boolean(content && JSON.stringify(content) !== JSON.stringify(accepted?.content))
  const status = knownGone ? 'gone' : storageFailure ? 'storage' : recoveryOnly ? recordFailure : pending ? state || 'unknown'
    : state && state !== 'saved' ? state : !input.valid && buffer.base ? 'invalid' : changed || !buffer.base
      ? 'local' : 'saved'
  const showContent = input.active && !failure && !knownGone
  const showEditor = showContent && !recoveryOnly
  return {
    title: t('drafts.editorTitle'), back: financeDestination('back', t('drafts.backToDrafts'), '/finance/live/drafts'),
    intro: t(canEdit ? 'drafts.intro' : 'drafts.readOnlyIntro'), status, knownGone, failure,
    disabled: !canEdit || state === 'gone' || state === 'conflict',
    remove: input.active && input.canRevoke && buffer.revision > 0 && !pending && state !== 'gone'
      ? { menuLabel: t('drafts.actions'), action: financeAction('delete-draft', t('drafts.delete')) } : null,
    issueAvailable: Boolean(input.canRenderIssue && accepted && !changed && status === 'saved' && !pending
      && !recoveryOnly && !storageFailure && !localError && input.canUseRecord),
    firstError: status === 'invalid' ? financeAction('firstError', t('drafts.firstError')) : null,
    viewOnly: canEdit === false && !recoveryOnly ? t('drafts.viewOnly') : null,
    localError,
    retryStorage: localError || storageFailure ? financeAction('retryStorage', t('drafts.retryStorage'), busy) : null,
    recovery: pending && !storageFailure && !localError ? {
      check: financeAction('check', t('drafts.check'), busy),
      retry: state === 'retry' && canEdit ? financeAction('retry', t('drafts.retryExact'), busy) : null,
    } : null,
    conflict: showContent && !recoveryOnly && state === 'conflict' && latest ? {
      title: t('drafts.currentSaved'), name: latest.content.billTo.commercial.legalName?.value ?? t('drafts.unnamed'),
      total: latest.preview ? latest.preview.currency + ' ' + latest.preview.grossAmount : null, hint: t('drafts.mergeHint'),
      continue: financeAction('continueCurrent', t('drafts.continueCurrent')),
    } : null,
    previous: showContent && !recoveryOnly && input.previousCount > 0
      ? { label: t('drafts.previousWords'), expanded: input.previousExpanded } : null,
    suggestClient: showEditor && !buffer.base && Boolean(buffer.clientIntent),
    editor: showEditor ? {
      tab: input.tab, tabs: draftTabs.map(value => ({ value, label: t(draftTabLabels[value]) })),
      missing: t('drafts.chooseFirst'),
    } : null,
    preview: showEditor && accepted?.preview ? {
      title: t('drafts.acceptedPreview'), description: t('drafts.previewHint'),
      facts: (['netAmount', 'taxAmount', 'grossAmount'] as const).map(key => ({
        label: t(draftAmountLabels[key]), value: accepted.preview!.currency + ' ' + accepted.preview![key],
      })),
    } : null,
  }
}

export function draftEvidencePresentation(files: NonNullable<DraftBuffer['base']>['evidence'], savedIds: readonly string[],
  disabled: boolean, t: FinanceText) {
  return {
    title: t('drafts.files'), empty: t('drafts.noFiles'),
    choose: !disabled && files.length < 20 ? financeAction('choose', t('evidence.chooseFile')) : null,
    files: files.map(({ attachmentId }) => ({ attachmentId, saved: savedIds.includes(attachmentId),
      remove: disabled ? null : financeAction('remove', t('evidence.removeLink')),
    })),
  }
}
