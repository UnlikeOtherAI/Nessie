import type { AppDetailRecord, FinanceBooksConfigure, FinanceBooksPreparation, FinanceBooksSetup } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import {
  useBooksConnection, useBooksControls, useBooksScope, useBooksVisibility,
} from '../../../components/features/apps/AppFinanceBooks'
import { useBooksDeclaration } from '../../../components/features/apps/AppFinanceBooksDeclaration'
import { isDeclaration, sameMap, useBooksProposals } from '../../../components/features/apps/AppFinanceBooksProposals'
import { useBooksSource } from '../../../components/features/apps/AppFinanceBooksSource'
import { booksErrorKey } from '../../../facades/apps/finance-books-hooks'
import { appText } from '../../../i18n/apps'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

type Props = { frame: AccountFrame; app: AppDetailRecord; selectTab: (tab: 'connect' | 'accounts') => void }
type Source = { teamName: string; connectionLabel: string; disambiguate: boolean }
type Current = Source & { frame: AccountFrame; identity: string; proposalId?: string }
type Controls = ReturnType<typeof useBooksControls>
type Actions = { frame: AccountFrame; source: Source; busy: boolean; close: () => void }

export function AppBooks(props: Props) {
  const scope = useBooksScope(props.app)
  return scope ? <Connections {...props} {...scope} key={scope.identity} /> : <AdminContent {...props.frame} />
}

function Connections({ frame, app, selectTab, teamId, identity }: Props & { teamId: string; identity: string }) {
  const { connection, proposalId, teamName, teamHomonym, homonym, select } = useBooksConnection(app, teamId)
  const { visible, cycle } = useBooksVisibility()
  const items = [...frame.items]
  items.push({ id: 'books', kind: 'row', label: appText('books.title'), detail: appText('books.explanation'),
    meta: appText('books.nativeIndependent') })
  if (!connection) {
    items.push({ id: 'first', kind: 'notice', label: appText('books.connectFirst') })
    if (app.availableForNewConnections) items.push({ id: 'connect-books', kind: 'button',
      label: appText('app.connect'), run: () => selectTab('connect') })
  } else {
    items.push({ id: 'books-account', kind: 'select', label: appText('books.connection'), selected: connection.id,
      choices: app.connections.map(row => ({ id: row.id, run: () => select(row.id),
        label: homonym(row.displayName) ? row.displayName + ' · ' + row.id : row.displayName })) })
    if (visible && teamName) return <Books key={connection.id + '-' + cycle} frame={{ ...frame, items }} teamName={teamName}
      connectionLabel={connection.displayName} disambiguate={teamHomonym || homonym(connection.displayName)}
      connectionId={connection.id} identity={identity + ':' + cycle} proposalId={proposalId}
      accounts={() => selectTab('accounts')} />
    items.push({ id: 'team', kind: 'loading', label: appText(visible ? 'books.teamLoading' : 'books.checkAgain') })
  }
  return <AdminContent {...frame} items={items} />
}

function Books({ frame, identity, connectionId, proposalId, accounts, ...source }: Current & {
  connectionId: string; accounts: () => void
}) {
  const open = useOpenRoute()
  const model = useBooksControls(connectionId, identity)
  const { error, reason, accountRepair, policyDenied, reload, setup } = model
  const policy: AdminItem = { id: 'policy', kind: 'button', label: appText('books.accessRules'),
    run: () => void open('/admin/advanced/access-rules') }
  const items = [...frame.items]
  if (error) {
    items.push({ id: 'books-error', kind: 'notice', tone: 'danger', label: appText(reason) })
    if (policyDenied) items.push(policy)
    if (accountRepair) items.push({ id: 'repair', kind: 'button', label: appText('books.openAccounts'), run: accounts })
    items.push({ id: 'again', kind: 'button', label: appText('books.checkAgain'), run: reload })
  } else if (!setup) items.push({ id: 'checking', kind: 'loading', label: appText('books.checking') })
  else return <Status frame={frame} source={source} setup={setup} policy={policy} model={model}
    identity={identity} proposalId={proposalId ?? model.completedProposal} />
  return <AdminContent {...frame} items={items} />
}

function useSourceItems(source: Source, setup: FinanceBooksSetup): AdminItem[] {
  const { fields, identifiersOpen, setIdentifiersOpen } = useBooksSource({ ...source, setup })
  return [...fields.map(({ label, value, id }, index): AdminItem => ({ id: 'source-' + index, kind: 'row',
    label, detail: value, meta: identifiersOpen ? id : undefined })),
  { id: 'identifiers', kind: 'switchRow', label: appText('books.identifiers'), checked: identifiersOpen,
    run: () => setIdentifiersOpen(!identifiersOpen) }]
}

type ReviewProps = { frame: AccountFrame; source: Source; setup: FinanceBooksSetup; model: Controls
  identity: string; proposalId?: string }

function Status({ policy, ...props }: ReviewProps & { policy: AdminItem }) {
  const { source, setup, model, frame } = props
  const items = [...frame.items, ...useSourceItems(source, setup)]
  const active = setup.binding && !setup.binding.retiredAt
  items.push({ id: 'status', kind: 'notice',
    label: appText(active ? 'books.configured' : setup.binding ? 'books.retired' : 'books.notConfigured') },
  { id: 'scope', kind: 'notice', label: appText('books.noFinancialReads') })
  if (!setup.canAdmin) {
    items.push({ id: 'denied', kind: 'notice', label: appText('books.errors.adminDenied') }, policy)
    return <AdminContent {...frame} items={items} />
  }
  const { setRetireOpen, prepare, busy, retire, retireOpen, preparation, setPreparation, configure, reload } = model
  if (active && setup.binding) {
    const generationId = setup.binding.generationId
    items.push({ id: 'retire', kind: 'button', label: appText('books.retire'), danger: true,
      disabled: busy, run: () => setRetireOpen(true) })
    if (retireOpen) return <Retire frame={{ ...frame, items }} setup={setup} source={source} busy={busy}
      close={() => setRetireOpen(false)} confirm={() => retire.mutate({ contractVersion: 1, generationId },
        { onSuccess: () => { setRetireOpen(false); reload() } })} />
  } else if (preparation) return <Declaration frame={{ ...frame, items }} source={source} busy={busy}
    key={preparation.preparationId} preparation={preparation} close={() => setPreparation(null)}
    save={input => configure.mutate(input, { onSuccess: reload })} />
  else items.push({ id: 'review', kind: 'button', label: appText('books.review'), primary: true, disabled: busy,
    run: () => prepare.mutate(undefined, { onSuccess: setPreparation }) })
  return <Requests {...props} frame={{ ...frame, items }} />
}

function Requests({ frame, source, setup, model, identity, proposalId }: ReviewProps) {
  const { t } = useTranslation('emailTriggerReplies')
  const { t: common } = useTranslation('common')
  const { checked, setChecked, failed, review, checkSource, admitted, disabled } = useBooksProposals({
    setup, identity, proposalId, prepareSource: () => model.prepare.mutateAsync(undefined),
    onCompleted: id => { model.setCompletedProposal(id); model.reload() },
  })
  if (!review.target && !review.data?.length) return <AdminContent {...frame} />
  const items = [...frame.items]
  items.push({ id: 'requests', kind: 'row', label: appText('books.requests') })
  if (review.isLoading) items.push({ id: 'loading', kind: 'loading', label: appText('books.checking') })
  if (review.isError || review.failure) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: appText(booksErrorKey(review.failure?.error)) },
  { id: 'retry', kind: 'button', label: common('retry'), run: review.refetch })
  if (failed) items.push({ id: 'changed', kind: 'notice', tone: 'danger', label: appText('books.errors.bindingChanged') })
  for (const row of review.data ?? []) {
    const { id, status } = row
    const declare = isDeclaration(row)
    items.push({ id, kind: 'row', label: appText(declare ? 'books.requestDeclare' : 'books.requestRetire'),
      detail: status === 'pending' ? undefined : appText('books.requestStatus.' + status) })
    if (status !== 'pending') continue
    const same = sameMap(row, setup)
    if (!same) items.push({ id: id + '-changed', kind: 'notice', tone: 'danger', label: appText('books.errors.bindingChanged') })
    if (same && admitted && checked?.id === id) {
      const props = { source, frame: { ...frame, items }, busy: disabled, close: () => setChecked(undefined) }
      const approve = () => void review.decide(row, 'approved')
      return declare ? <Declaration {...props} key={checked.source.preparationId} preparation={checked.source}
        save={approve} />
        : <Retire {...props} setup={checked.source.setup} confirm={approve} />
    }
    items.push({ id: id + '-review', kind: 'button', label: appText('books.reviewRequest'),
      disabled: disabled || !same, run: () => void checkSource(row) },
    { id: id + '-decline', kind: 'button', label: t('decline'), disabled,
      run: () => { setChecked(undefined); void review.decide(row, 'declined') } })
  }
  return <AdminContent {...frame} items={items} />
}

function Retire({ frame, setup, source, busy, confirm, close }: Actions & {
  setup: FinanceBooksSetup; confirm: () => void
}) {
  const cancel = () => { if (!busy) close() }
  const items = useSourceItems(source, setup)
  items.push({ id: 'notice', kind: 'notice', tone: 'warning',
    label: appText('books.retireBody', { books: setup.books.name, team: source.teamName }) },
  { id: 'confirm', kind: 'button', label: appText('books.retire'), danger: true, disabled: busy, run: confirm },
  { id: 'cancel', kind: 'button', label: appText('books.cancel'), disabled: busy, run: cancel })
  return <AdminContent {...frame} sheet={{ title: appText('books.retireTitle'), items, close: cancel }} />
}

function Declaration({ frame, source, busy, preparation, save, close }: Actions & {
  preparation: FinanceBooksPreparation; save: (input: FinanceBooksConfigure) => void
}) {
  const { checked, setChecked, confirm, setConfirm, expired, setup, submit } = useBooksDeclaration(preparation, save)
  const cancel = () => { if (!busy) { if (confirm && !expired) setConfirm(false); else close() } }
  const items = useSourceItems(source, setup)
  if (expired) items.push({ id: 'expired', kind: 'notice', tone: 'warning', label: appText('books.errors.preparationExpired') })
  else {
    items.push({ id: 'exclusive', kind: 'notice', label: appText('books.exclusive') })
    if (confirm) items.push({ id: 'statement', kind: 'notice', label: appText('books.declaration') })
    else items.push({ id: 'declaration', kind: 'switchRow', checked, label: appText('books.declaration'),
      run: busy ? undefined : () => setChecked(!checked) })
    items.push({ id: confirm ? 'confirm' : 'save', kind: 'button', disabled: busy || !checked, primary: true,
      label: appText(confirm ? 'books.confirmOwnership' : 'books.save'), run: confirm ? submit : () => setConfirm(true) })
  }
  items.push({ id: 'cancel', kind: 'button', label: appText(expired ? 'books.checkAgain' : 'books.cancel'),
    disabled: busy, run: cancel })
  return <AdminContent {...frame} sheet={{ title: appText(confirm ? 'books.confirmTitle' : 'books.review'), close: cancel, items }} />
}
