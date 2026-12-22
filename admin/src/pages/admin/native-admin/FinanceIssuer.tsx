import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity } from '../../../facades/finance-entities/active-entity'
import type { FinanceNativeIssuerGateway } from '../../../facades/finance-native-issuer/gateway'
import { financeProposalStatusKey } from '../../../facades/finance-proposals'
import { useFinanceNativeIntegration } from '../../../components/features/finance/native-summary/integration'
import { useIssuerSettings } from '../../../components/features/finance/native-issuer/FinanceNativeIssuerPage'
import { useIssuerProposals } from '../../../components/features/finance/native-issuer/IssuerProposals'
import { useIssuerSeries } from '../../../components/features/finance/native-issuer/IssuerSeries'
import { useIssuerJurisdiction } from '../../../components/features/finance/native-issuer/IssuerJurisdictionCard'
import { issuerTaxChange, type IssuerEditor } from '../../../components/features/finance/native-issuer/IssuerFields'
import { formatFinanceDateTime } from '../../../components/features/finance/FinanceProposalSection'
import { financeSettingsPath } from '../../../navigation/finance-settings-paths'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick } from './AdminFields'
import { financeFields } from './FinanceFields'
import { InvoiceAppearance } from './InvoiceAppearance'

type Settings = ReturnType<typeof useIssuerSettings>

export function FinanceIssuer(frame: AccountFrame) {
  const { issuer } = useFinanceNativeIntegration()
  const { t } = useTranslation('financeNativeIssuer')
  const { activeEntityId, entitySelectionInvalid } = useActiveFinanceEntity()
  if (!issuer?.gateway) return <AdminContent {...frame}
    items={[...frame.items, { id: 'unavailable', kind: 'notice', label: t('unavailable') }]} />
  return <Issuer key={entitySelectionInvalid ? 'invalid' : activeEntityId ?? 'default'}
    gateway={issuer.gateway} frame={frame} />
}

function Issuer({ gateway, frame }: { gateway: FinanceNativeIssuerGateway; frame: AccountFrame }) {
  const { activeEntity, activeEntityId, entities, selectEntity, isLoading, entitySelectionInvalid } =
    useActiveFinanceEntity()
  const settings = useIssuerSettings(gateway, activeEntityId, activeEntity?.countryCode ?? null,
    !isLoading && !entitySelectionInvalid, entitySelectionInvalid)
  const { t, model, canPrefill, editor, open, actions } = settings
  const { t: finance } = useTranslation('finance')
  const items = [...frame.items]
  if (entities.length) {
    items.push({ id: 'entity-help', kind: 'row', label: t('entityBar.title'), detail: t('entityBar.hint') },
      pick('active', t('entityBar.label'), activeEntityId ?? '', entities.map(e => ({
        value: e.id, label: [e.name, e.countryCode, e.currency].join(' · '),
      })), selectEntity),
      { id: 'manage', kind: 'button', label: finance('entities.actions.manage'),
        run: () => void open(financeSettingsPath('entities')) })
    if (canPrefill && activeEntity) items.push({ id: 'prefill-hint', kind: 'notice',
      label: t('entityBar.prefillHint', { name: activeEntity.name, country: activeEntity.countryCode }) },
    { id: 'prefill', kind: 'button', label: t('entityBar.prefillAction'),
      run: () => editor.prefillFromEntity(activeEntity) })
  }
  if (model.readNotice) {
    items.push({ id: 'read', kind: 'notice', label: model.readNotice.message,
      tone: model.readNotice.alert ? 'danger' : undefined })
    if (model.readNotice.retry) items.push({ id: 'refresh', kind: 'button', label: model.refresh.label,
      run: editor.refresh })
  }
  const next = { ...frame, items }
  return actions?.view ? <Proposals frame={next} settings={settings} />
    : <Configuration frame={next} settings={settings} />
}

function Proposals({ frame, settings }: { frame: AccountFrame; settings: Settings }) {
  const { editor } = settings
  const { t, i18n, approval, decision, common, proposals, describe } = useIssuerProposals(editor.refresh)
  const items = [...frame.items]
  if (proposals.target && proposals.isLoading) items.push({ id: 'pending-review', kind: 'loading', label: t('loading') })
  if ((proposals.target || proposals.data?.length) && (proposals.failure || proposals.isError)) {
    items.push({ id: 'failed-review', kind: 'notice', label: t('unavailable'), tone: 'danger' },
      { id: 'retry-review', kind: 'button', label: common('retry'), run: proposals.refetch })
  }
  if (proposals.canUse()) for (const row of proposals.data ?? []) {
    const { issuer, details } = describe(row)
    const prefix = 'review-' + row.id
    items.push({ id: prefix, kind: 'row', label: t(issuer ? 'save' : 'createSeries'),
      detail: approval(financeProposalStatusKey[row.status]) })
    details.forEach(([label, value], i) => items.push({ id: prefix + '-' + i,
      kind: 'row', label, detail: String(value || t('missing')) }))
    if (row.status === 'pending') items.push({ id: prefix + '-expires', kind: 'row', label: decision('expires'),
      detail: formatFinanceDateTime(row.expiresAt, i18n.language) },
    { id: prefix + '-approve', kind: 'button', primary: true, label: approval('child.approvalGate.approve'),
      disabled: proposals.saving || !(issuer ? editor.canConfigure : editor.canCreateSeries),
      run: () => void proposals.decide(row, 'approved') },
    { id: prefix + '-decline', kind: 'button', label: decision('decline'), disabled: proposals.saving,
      run: () => void proposals.decide(row, 'declined') })
  }
  return <Configuration frame={{ ...frame, items }} settings={settings} />
}

function Configuration({ frame, settings }: { frame: AccountFrame; settings: Settings }) {
  const { model, editor, setTab, setHistory } = settings
  const { intro, status, pending, retryStorage, rebase, current, history } = model
  const items = [...frame.items]
  if (!intro) return <AdminContent {...frame} />
  items.push({ id: 'intro', kind: 'notice', label: intro })
  if (status) items.push({ id: 'status', kind: 'notice', label: status.message, tone: status.alert ? 'danger' : undefined })
  if (pending) {
    items.push({ id: 'pending', kind: 'notice', label: pending.hint })
    for (const action of pending.actions) items.push({ id: 'pending-' + action.id, kind: 'button',
      label: action.label, disabled: action.disabled,
      run: () => action.id === 'refresh' ? editor.refresh() : void editor.perform(action.id) })
  }
  if (retryStorage) items.push({ id: 'storage', kind: 'button', label: retryStorage.label,
    disabled: retryStorage.disabled, run: () => void editor.retryStorage() })
  if (rebase) items.push({ id: 'rebase', kind: 'row', label: rebase.title, detail: rebase.description },
    { id: 'continue', kind: 'button', label: rebase.action.label, disabled: rebase.action.disabled,
      run: () => void editor.continueCurrent() })
  if (!current) return <AdminContent {...frame} items={items} />
  if (current.notice) items.push({ id: 'current', kind: 'notice', label: current.notice })
  items.push({ id: 'issuer-tab', kind: 'chips', label: model.title, selected: current.tab,
    choices: current.tabs.map(({ value, label }) => ({ id: value, label, run: () => setTab(value) })) })
  const conflict = current.conflict
  if (conflict) {
    items.push({ id: 'conflict', kind: 'row', label: conflict.title,
      detail: [conflict.description, conflict.name].filter(Boolean).join('\n') })
    if (conflict.action) items.push({ id: 'resolve', kind: 'button', disabled: conflict.action.disabled,
      label: conflict.action.label, run: () => void editor.continueCurrent() })
  }
  const footer: AdminItem[] = []
  if (current.tab !== 'series') {
    if (current.formError) footer.push({ id: 'invalid', kind: 'notice', tone: 'danger', label: current.formError })
    const errors = current.showErrors
    if (errors) footer.push({ id: 'errors', kind: 'button', label: errors.label, run: () => setTab(errors.tab) })
    if (current.submit) footer.push({ id: 'save', kind: 'button', primary: true, label: current.submit.label,
      disabled: current.submit.disabled, run: () => void editor.perform('configure') })
    if (current.localHint) footer.push({ id: 'local', kind: 'notice', label: current.localHint })
  }
  if (history) {
    footer.push({ id: 'history', kind: 'button', label: history.title, run: () => setHistory(old => !old) })
    if (history.expanded) for (const row of history.rows) footer.push({ id: 'history-' + row.id,
      kind: 'row', label: row.label, detail: row.value, meta: row.status })
  }
  const props = { frame: { ...frame, items }, editor, footer }
  if (current.tab === 'series') return <Series {...props} />
  if (current.tab === 'appearance') return <InvoiceAppearance {...props} />
  return <Identity {...props} settings={settings} tax={current.tab === 'tax'} />
}

function Identity({ frame, settings, tax, footer }: {
  frame: AccountFrame; settings: Settings; tax: boolean; footer: AdminItem[]
}) {
  const { t, editor, form } = settings
  const values = editor.draft.draft.form
  const disabled = !editor.canConfigure || editor.busy
  const jurisdiction = useIssuerJurisdiction(values.country)
  const items = [...frame.items]
  const addSection = (section: typeof form.tax[number], key: string) => {
    items.push({ id: key, kind: 'row', label: section.title, detail: section.description },
      ...financeFields(key, section.fields, disabled, tax ? issuerTaxChange(editor) :
        (id, value) => editor.change(id, value)))
    if (section.notice) items.push({ id: key + '-notice', kind: 'notice', label: section.notice })
  }
  if (tax) {
    if (jurisdiction) {
      const { spec, basis, eInvBadge, eInvTone } = jurisdiction
      items.push({ id: 'jurisdiction', kind: 'row',
        label: t('jurisdiction.title', { country: spec.countryName, code: spec.countryCode }) },
      { id: 'mandate', kind: 'notice', label: eInvBadge, tone: eInvTone === 'warning' ? 'warning' : undefined })
      jurisdiction.items.forEach(({ label, value }, i) => items.push({ id: 'rule-' + i, kind: 'row',
        label, detail: value }))
      items.push({ id: 'note', kind: 'notice', label: spec.eInvoicing2026.effectiveNote },
        { id: 'basis', kind: 'notice', label: basis })
    }
    form.tax.forEach((section, index) => addSection(section, 'tax-' + index))
  } else {
    addSection(form.identity, 'identity')
    for (const group of form.registrations) {
      const rows = values[group.id]
      items.push({ id: group.id, kind: 'row', label: group.title })
      for (const { index, fields, remove } of group.rows) {
        const key = group.id + '-' + rows.length + '-' + index
        items.push(...financeFields(key, fields, disabled, (part, value) => editor.change(group.id,
          rows.map((row, at) => at === index ? { ...row, [part]: value } : row))),
        { id: key + '-remove', kind: 'button', label: remove.accessibleLabel, disabled: remove.disabled || disabled,
          run: () => editor.change(group.id, rows.filter((_, at) => at !== index)) })
      }
      if (group.add) items.push({ id: group.id + '-add', kind: 'button', disabled, label: group.add.label,
        run: () => editor.change(group.id, [...rows, { scheme: '', value: '' }]) })
    }
    addSection(form.commercial, 'commercial')
    for (const id of ['fTaxApproved', 'inLiquidation'] as const) {
      if (id === 'fTaxApproved' && values.country !== 'SE' && !values.fTaxApproved) continue
      items.push({ id, kind: 'switchRow', label: t('fields.' + id), checked: values[id],
        run: disabled ? undefined : () => editor.change(id, !values[id]) })
    }
  }
  return <AdminContent {...frame} items={[...items, ...footer]} />
}

function Series({ frame, editor, footer }: { frame: AccountFrame; editor: IssuerEditor; footer: AdminItem[] }) {
  const { form, model: { inventory, create, notice } } = useIssuerSeries(editor)
  const items = [...frame.items]
  if (inventory) {
    const { table } = inventory
    items.push({ id: 'inventory', kind: 'row', label: table.title, detail: inventory.description })
    if (inventory.error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: inventory.error })
    else if (inventory.loading) items.push({ id: 'loading', kind: 'loading' })
    else if (!table.rows.length) items.push({ id: 'empty', kind: 'empty', label: table.emptyLabel })
    else for (const row of table.rows) items.push({ id: row.id, kind: 'row', label: row.cells[0] ?? table.title,
      detail: row.cells.slice(1).map((value, i) => table.columns[i + 1]?.label + ' · ' + value).join('\n') })
  }
  if (create) items.push({ id: 'series', kind: 'row', label: create.title, detail: create.description },
    ...financeFields('series', create.fields, editor.busy, (id, value) => editor.changeSeries({ ...form, [id]: value })),
    { id: 'create', kind: 'button', primary: true, label: create.submit.label,
      disabled: create.submit.disabled, run: () => void editor.perform('series') })
  else if (notice) items.push({ id: 'notice', kind: 'notice', label: notice })
  return <AdminContent {...frame} items={[...items, ...footer]} />
}
