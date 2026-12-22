import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { COMPUTER_SESSIONS_PATH, computerPath } from '../../../navigation/computers'
import { useComputersScreen } from '../../ComputersPage'
import { useComputerAudience } from '../../../components/features/executors/home/ComputerAccessControl'
import { COMPUTER_GUIDE_URL } from '../../../components/features/executors/home/computer-downloads'
import { useComputerWords } from '../../../components/features/executors/home/computer-presentation'
import { presenceIsConnected, type ComputerSummary } from '../../../components/features/executors/home/computers-home-model'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { ComputerPairing, setupItems, type ComputerList } from './ComputerPairing'
import { ComputerAccessReview, ComputerDrafts, ComputerPromotion } from './ComputerReviews'

export default function Computers({ publish }: AdminPublisher) {
  const model = useComputersScreen()
  const { list, catalogue, t, data, navigate, linkedAccessChangeId, promotionId, clearLinkedReview } = model
  const { t: sessions } = useTranslation('executors')
  const { state, footer } = useAdminList()
  const words = useComputerWords()
  const [help, setHelp] = useState(false)
  const title = t(useLocation().pathname.includes('/personal/') ? 'titlePersonal' : 'title')
  const items: AdminItem[] = [
    { id: 'intro', kind: 'notice', label: t('description') },
    { id: 'add', kind: 'button', label: t('addComputer'), primary: true, run: () => model.setAdding(true) },
    { id: 'sessions', kind: 'row', label: sessions('sessions.list'), detail: sessions('sessions.subtitle'),
      run: () => void navigate(COMPUTER_SESSIONS_PATH) },
    { id: 'help', kind: 'row', label: t('help.show'), run: () => setHelp(true) },
  ]
  const { drafts, computers } = data
  if (drafts) items.push({ id: 'drafts', kind: 'row', label: t('drafts.review'),
    detail: t(drafts.computer ? 'drafts.notice' : 'drafts.noticeAnywhere', { ...drafts }),
    run: () => model.setShowDrafts(true) })
  const frame = { publish, title, items }
  // Keep the active review and in-memory pairing state independent of live list changes.
  if (linkedAccessChangeId) return <ComputerAccessReview key={linkedAccessChangeId} frame={frame} open
    accessChangeId={linkedAccessChangeId} confirmationToken={model.confirmationToken} onClose={clearLinkedReview} />
  if (promotionId) return <ComputerPromotion key={promotionId} frame={frame} open
    promotionId={promotionId} confirmationToken={model.promotionToken} onClose={clearLinkedReview} />
  if (model.adding) return <ComputerPairing frame={frame} model={model} />
  if (model.showDrafts) return <ComputerDrafts frame={frame} executors={catalogue.data ?? []}
    onClose={() => model.setShowDrafts(false)} onPrepared={model.preparedChange} />
  if (help) {
    const close = () => setHelp(false)
    const content: AdminItem[] = [{ id: 'can', kind: 'row', label: t('help.canDo.title'),
      detail: ['read', 'edit', 'run', 'browse', 'code', 'apps'].map(key => t(`help.canDo.${key}`)).join('\n\n') }]
    for (const id of ['decides', 'connects']) content.push({ id, kind: 'row',
      label: t(`help.${id}.title`), detail: t(`help.${id}.body`) })
    content.push({ id: 'words', kind: 'notice', label: t('help.words.title') })
    for (const id of ['online', 'ownerPaused', 'offline', 'paused', 'disconnected', 'error'] as const) {
      content.push({ id, kind: 'row', label: words.presence(id).label, detail: t(`help.words.${id}`) })
    }
    content.push({ id: 'guide', kind: 'row', label: t('help.guide'), run: () => void openExternalUrl(COMPUTER_GUIDE_URL) },
      { id: 'close', kind: 'button', label: t('close'), run: close })
    return <AdminContent {...frame} sheet={{ title: t('help.title'), items: content, close }} />
  }
  const status = state(list.query)
  const tail = footer(list)
  if (!status && (data.firstTime || !data.total)) {
    tail.push({ id: 'first', kind: 'notice', label: t(data.total ? 'othersSetUp' : 'empty.body') }, ...setupItems(model))
  }
  if (status || !computers.length) return <AdminContent {...frame} items={[...items, ...(status ?? tail)]} />
  return <ComputerRow key={computers[0]!.id} rows={computers} frame={frame} tail={tail} model={model} />
}

// Each row observes the same team-scoped sharing query and pending writes as the web Access column.
function ComputerRow({ frame, rows, tail, model }: {
  frame: AccountFrame; rows: ComputerSummary[]; tail: AdminItem[]; model: ComputerList
}) {
  const computer = rows[0]!
  const { id, name, presence, lastSeenAt, os, running, syncing } = computer
  const words = useComputerWords()
  const audience = useComputerAudience({ computer, teamId: model.me?.context.teamId, teamName: model.teamName })
  const { t, sharing } = audience
  const detail = [words.os(os), words.presence(presence).label,
    !presenceIsConnected(presence) && t('table.lastSeen', { when: words.ago(lastSeenAt, Date.now()) }),
    running > 0 && t('table.running', { count: running }), syncing && t('table.syncing')].filter(Boolean).join(' · ')
  const row: AdminItem = { id, kind: 'row', label: name, detail, run: () => void model.navigate(computerPath(id)) }
  const items = [...frame.items, row]
  if (audience.kind === 'pending') row.meta = t('sharing.loading')
  else if (audience.kind === 'error') items.push({ id: 'retry-' + id, kind: 'row',
    label: t('sharing.loadFailed'), detail: t('sharing.retry'), run: () => void sharing.refetch() })
  else row.meta = audience.summary
  if (audience.kind === 'edit') {
    const { change, actions, manage } = audience
    if (!change?.pending && !sharing.isFetching) {
      row.choices = [...actions.filter(choice => !choice.checked), manage].map(choice =>
        ({ id: choice.id, label: choice.label, run: choice.onSelect }))
    }
    if (change?.error) items.push({ id: 'error-' + id, kind: 'notice', tone: 'danger',
      label: formErrorMessage(change.error, t('sharing.saveFailed')) })
  }
  return rows[1] ? <ComputerRow key={rows[1].id} frame={{ ...frame, items }} rows={rows.slice(1)} tail={tail}
    model={model} /> : <AdminContent {...frame} items={[...items, ...tail]} />
}
