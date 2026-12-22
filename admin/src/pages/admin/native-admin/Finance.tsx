import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useFinanceConsent } from '../../../components/features/finance/terms/FinanceTermsGate'
import { ConnectedFinanceNativeProvider } from '../../../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { useFinancePageGuide } from '../../../components/features/finance/help/useFinancePageGuide'
import { useFinancePageAdmission } from '../../../facades/finance-page-read'
import { financeHelpModel, type FinanceHelpText } from '../../../facades/finance-help/model'
import { FINANCE_HELP_NAMESPACES } from '../../../facades/finance-help/content'
import { financeHelpPage } from '../../../facades/finance-help/pages'
import { financeSettingsTabs } from '../../../navigation/finance-settings-paths'
import { useTabParam } from '../../../navigation/useTabParam'
import { openExternalUrl } from '../../../lib/open-external-url'
import type { AdminPublisher, AdminItem } from '../../../lib/native-admin-presentation'
import { AdminContent } from './AdminContent'
import { FinanceBanks } from './FinanceBanks'
import { FinanceAccess } from './FinanceAccess'
import { FinanceEntities } from './FinanceEntities'
import { FinanceLedger, FinanceLabels } from './FinanceBooks'
import { FinanceReporting } from './FinanceReporting'
import { FinancePayroll } from './FinancePayroll'
import { FinanceIssuer } from './FinanceIssuer'

export default function Finance({ publish }: AdminPublisher) {
  const { t } = useTranslation('finance')
  const { enabled, identity, covered } = useFinancePageAdmission()
  if (!enabled || covered) return <AdminContent publish={publish} title={t('bankSettings.settings')}
    items={[{ id: 'denied', kind: 'empty', label: t('cash.denied') }]} />
  return <Consent key={identity} publish={publish} />
}

function Consent({ publish }: AdminPublisher) {
  const { t, status, acks, setAcks, scrolledToEnd, setScrolledToEnd, submitting, submitError,
    leaveFinance, canAccept, handleAccept } = useFinanceConsent()
  const title = t('terms.screenTitle')
  const items: AdminItem[] = []
  const decline: AdminItem = { id: 'decline', kind: 'button', label: t('terms.declineAndLeave'),
    run: leaveFinance, disabled: submitting }
  if (status.isError) items.push({ id: 'failed', kind: 'notice', label: t('terms.loadError'), tone: 'danger' },
    { id: 'retry', kind: 'button', label: t('terms.retry'), run: () => void status.refetch() }, decline)
  else if (!status.data) items.push({ id: 'loading', kind: 'loading' })
  else if (status.data.accepted) {
    return <ConnectedFinanceNativeProvider><Settings publish={publish} /></ConnectedFinanceNativeProvider>
  } else {
    const { document: doc, currentVersion } = status.data
    items.push({ id: 'terms', kind: 'row', label: t('terms.heading'),
      detail: t('terms.versionBadge', { version: currentVersion }) + ' · ' + doc.language.toUpperCase() },
    { id: 'summary', kind: 'notice', tone: 'warning', label: doc.topSummary },
    { id: 'digest', kind: 'row', label: t('terms.fullTermsHeading'),
      detail: t('terms.documentDigest', { date: doc.effectiveDate, hash: doc.contentSha256 }) })
    if (!scrolledToEnd) items.push({ id: 'hint', kind: 'notice', label: t('terms.scrollToBottomHint') })
    for (const clause of doc.clauses) items.push({ id: 'clause-' + clause.id, kind: 'row',
      label: clause.heading, detail: clause.body })
    items.push({ id: 'end-' + doc.contentSha256, kind: 'termsEnd', label: t('terms.acknowledgementsHeading'),
      run: scrolledToEnd ? undefined : () => setScrolledToEnd(true) })
    for (const id of Object.keys(acks) as (keyof typeof acks)[]) {
      items.push({ id, kind: 'switchRow', checked: acks[id], label: t('terms.checks.' + id),
        run: submitting ? undefined : () => setAcks(old => ({ ...old, [id]: !old[id] })) })
    }
    if (submitError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: submitError })
    items.push({ id: 'accept', kind: 'button', primary: true, disabled: !canAccept, run: () => void handleAccept(),
      label: t(submitting ? 'terms.accepting' : 'terms.acceptAndContinue') }, decline)
  }
  return <AdminContent publish={publish} items={items} title={title} />
}

function Settings({ publish }: AdminPublisher) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [section, change] = useTabParam('section', financeSettingsTabs, 'banks', {
    clears: ['tab', 'ratePage', 'rateFrom', 'rateTo', 'rateDate', 'proposal', 'bankReturn', 'add', 'employer'],
  })
  const { pathname, search } = useLocation()
  const { t: guide } = useTranslation(FINANCE_HELP_NAMESPACES)
  const text = guide as unknown as FinanceHelpText
  const page = financeHelpPage(pathname, search)
  const root = useRef<HTMLDivElement>(null)
  useFinancePageGuide(root, page, text)
  const model = financeHelpModel(page, text)
  const [help, show] = useState(false)
  const title = t('bankSettings.settings')
  const items: AdminItem[] = [{ id: 'section', kind: 'tabs', label: title, selected: section,
    choices: financeSettingsTabs.map(id => ({ id, label: t('bankSettings.tabs.' + id), run: () => change(id) })) },
    { id: 'help', kind: 'row', label: model.title, run: () => show(true) }]
  const content: AdminItem[] = [{ id: 'summary', kind: 'notice', label: model.summary }]
  for (const group of model.groups) {
    content.push({ id: group.id, kind: 'row', label: group.title })
    group.facts.forEach((fact, index) => content.push({ id: group.id + index, kind: 'row',
      label: fact.label, detail: fact.value }))
  }
  content.push({ id: 'guide', kind: 'button', label: common('helpRail.guide'), run: () =>
    void openExternalUrl('https://nessie.works/docs/clients#' +
      (section === 'banks' ? 'finance-bank-reconciliation' : 'team-finance')) })
  const Panel = { banks: FinanceBanks, access: FinanceAccess, entities: FinanceEntities, issuer: FinanceIssuer,
    labels: FinanceLabels, ledger: FinanceLedger, reporting: FinanceReporting,
    employers: FinancePayroll, payroll: FinancePayroll }[section]
  return <><div ref={root} data-nessie-finance-help />
    <Panel key={section} title={title} items={items} section={section} publish={screen => publish(help
      ? { ...screen, sheet: { title: model.title, items: content, close: () => show(false) } } : screen)} /></>
}
