import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  SAFEGUARDING_DECISIONS, type SafeguardingCaseDetail, type SafeguardingDecision, type SafeguardingDecisionBody,
} from '@nessie/schemas'
import {
  useDecideSafeguardingCase, useIsSafeguardingReviewer, useSafeguardingCase,
  useSafeguardingCases, useSafeguardingConversation,
} from '../../../facades/safeguarding/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { caseDate, caseTitle, SAFEGUARDING_PATH, safeguardingCasePath } from '../../../components/features/safeguarding/safeguarding-view'
import { AdminContent, useAdminList } from './AdminContent'

const statuses = ['open', 'decided'] as const

// No protected query or action mounts until both reviewer flags are present.
export default function Safeguarding({ publish }: AdminPublisher) {
  const { t } = useTranslation('safeguarding')
  const reviewer = useIsSafeguardingReviewer()
  const { pathname } = useLocation()
  if (!reviewer) return <AdminContent title={t('title')} publish={publish}
    items={[{ id: 'denied', kind: 'empty', label: t('refused') }]} />
  if (pathname === SAFEGUARDING_PATH) return <Queue publish={publish} />
  return <CasePage publish={publish} caseId={pathname.split('/').at(-1) ?? ''} />
}

function Queue({ publish }: AdminPublisher) {
  const { t, i18n } = useTranslation('safeguarding')
  const navigate = useOpenRoute()
  const [status, select] = useTabParam('status', statuses, 'open')
  const open = useSafeguardingCases('open', true)
  const decided = useSafeguardingCases('decided', status === 'decided')
  const list = status === 'open' ? open : decided
  const { state } = useAdminList()
  const current = open.isSuccess && open.isFetchedAfterMount ? open.data : undefined
  const count = current?.items.length ?? 0
  const items: AdminItem[] = [
    { id: 'status', kind: 'tabs', label: t('statusLabel'), selected: status, choices: [
      { id: 'open', label: count ? t('open') + ' (' + count + ')' : t('open'), run: () => select('open') },
      { id: 'decided', label: t('decided'), run: () => select('decided') },
    ] },
    { id: 'intro', kind: 'notice', label: t('intro') },
  ]
  if (current?.uncheckedRuns) items.push({ id: 'unchecked', kind: 'notice', tone: 'warning',
    label: t('unchecked', { count: current.uncheckedRuns }) })
  const progress = state(list, t('loadFailed'))
  if (progress) items.push(...progress)
  else if (!list.isFetchedAfterMount) items.push({ id: 'loading', kind: 'loading', label: t('loading') })
  else if (!list.data?.items.length) items.push({
    id: 'empty', kind: 'empty', label: t(status === 'open' ? 'emptyOpen' : 'emptyDecided'),
  })
  else for (const row of list.data.items) {
    items.push({ id: row.id, kind: 'row', label: caseTitle(row, t),
      meta: row.status === 'open' ? t('row.waiting') : t('decided'),
      detail: [row.decision && t(`decision.${row.decision}`),
        t('row.opened', { when: caseDate(row.openedAt, i18n.language) }), row.reason].filter(Boolean).join(' · '),
      run: () => void navigate(safeguardingCasePath(row.id)) })
  }
  return <AdminContent title={t('title')} items={items} publish={publish} />
}

function CasePage({ caseId, publish }: AdminPublisher & { caseId: string }) {
  const { t } = useTranslation('safeguarding')
  const { state } = useAdminList()
  const query = useSafeguardingCase(caseId, true)
  // A conversation read is separately authorised and audited. Wait for this visit's case response.
  if (query.isSuccess && query.isFetchedAfterMount && query.data.id === caseId) {
    return <Review key={caseId} detail={query.data} publish={publish} />
  }
  return <AdminContent title={t('case.title')} publish={publish}
    items={state(query, t('case.loadFailed')) ?? [{ id: 'loading', kind: 'loading', label: t('loading') }]} />
}

function useConversation(caseId: string): AdminItem[] {
  const { t, i18n } = useTranslation('safeguarding')
  const { state } = useAdminList()
  const query = useSafeguardingConversation(caseId, true)
  const progress = state(query, t('loadFailed'))
  if (progress) return progress
  if (!query.isFetchedAfterMount) return [{ id: 'loading', kind: 'loading', label: t('loading') }]
  if (!query.data?.items.length) return [{ id: 'empty', kind: 'empty', label: t('conversation.empty') }]
  const rows: AdminItem[] = []
  if (query.data.truncated) rows.push({ id: 'truncated', kind: 'notice', label: t('conversation.truncated') })
  for (const [index, message] of query.data.items.entries()) {
    const { speaker } = message
    const name = speaker.kind === 'agent' ? speaker.name || t('conversation.agent')
      : speaker.kind === 'member' ? t('conversation.member') : t('conversation.otherPerson')
    // Read-only rows intentionally have no message actions, identity link or clipboard menu.
    rows.push({ kind: 'row', id: 'message-' + index, label: name, detail: message.content,
      meta: [caseDate(message.createdAt, i18n.language), message.deleted && t('conversation.removed')]
        .filter(Boolean).join(' · ') })
  }
  return rows
}

function useDecision(caseId: string): AdminItem[] {
  const { t } = useTranslation('safeguarding')
  const [decision, choose] = useState<SafeguardingDecision>()
  const [conversation, setConversation] = useState<SafeguardingDecisionBody['conversation']>('keep_withheld')
  const [missing, setMissing] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const pending = useRef(false)
  const save = useDecideSafeguardingCase(caseId)
  const items: AdminItem[] = [{ id: 'decisionIntro', kind: 'notice', label: t('decide.intro') }]
  if (save.isPending) return [{ id: 'saving', kind: 'loading', label: t('loading') }]
  items.push({ id: 'decision', kind: 'select', label: t('decide.decisionLabel'), selected: decision ?? '',
    choices: [
      { id: '', label: t('decide.chooseDecision'), run: () => choose(undefined) },
      ...SAFEGUARDING_DECISIONS.map(value => ({ id: value, label: t(`decision.${value}`), run: () => choose(value) })),
    ] })
  if (decision) items.push({ id: 'help', kind: 'notice', label: t(`decisionHelp.${decision}`) })
  else if (attempted) items.push({ id: 'choose', kind: 'notice', tone: 'warning', label: t('decide.chooseDecision') })
  items.push(
    { id: 'note', kind: 'area', form: 'decision', label: t('decide.noteLabel'), detail: t('decide.noteHelp'),
      required: true, limit: 4000, value: '', error: missing ? t('decide.noteRequired') : undefined },
    { id: 'conversation', kind: 'select', label: t('decide.conversationLabel'), selected: conversation, choices: [
      { id: 'keep_withheld', label: t('decide.keepWithheld'), run: () => setConversation('keep_withheld') },
      { id: 'release', label: t('decide.release'), run: () => setConversation('release') },
    ] },
    { id: 'visibility', kind: 'notice', tone: conversation === 'release' ? 'warning' : undefined,
      label: t(conversation === 'release' ? 'decide.releaseHelp' : 'decide.keepWithheldHelp') },
  )
  if (save.isError) items.push({ id: 'errorDecision', kind: 'notice', tone: 'danger', label: t('decide.failed') })
  items.push({ kind: 'submit', id: 'submit', form: 'decision', label: t('decide.submit'), primary: true,
    run: values => {
      if (pending.current) return
      const note = values.note?.trim()
      setAttempted(true)
      setMissing(!note)
      if (!decision || !note) return
      pending.current = true
      save.mutate({ decision, note, conversation }, { onSettled: () => { pending.current = false } })
    } })
  return items
}

function Review({ detail, publish }: AdminPublisher & { detail: SafeguardingCaseDetail }) {
  const { t, i18n } = useTranslation('safeguarding')
  const date = (iso: string) => caseDate(iso, i18n.language)
  const messages = useConversation(detail.id)
  const form = useDecision(detail.id)
  const outcome = t(`decision.${detail.decision ?? 'closed_no_action'}`)
  const items: AdminItem[] = [
    { id: 'result', kind: 'row', label: detail.status === 'open' ? t('row.waiting') : outcome,
      detail: detail.laterJudgements ? t('case.laterJudgements', { count: detail.laterJudgements }) : undefined },
    { id: 'reason', kind: 'row', label: t('case.reasonLabel'), detail: detail.reason },
    { id: 'team', kind: 'row', label: t('case.team'), detail: detail.teamName ?? t('case.teamUnknown') },
    { id: 'age', kind: 'row', label: t('case.ageBand'), detail: t(`ageBand.${detail.ageBand ?? 'unknown'}`) },
    { id: 'opened', kind: 'row', label: t('case.opened'), detail: date(detail.openedAt) },
    { id: 'state', kind: 'row', label: t('case.conversationState'), detail: t(detail.withheld ? 'case.withheld' : 'case.released') },
    { id: 'messages', kind: 'row', label: t('conversation.title') },
    ...messages,
    { id: 'decide', kind: 'row', label: t('decide.title') },
  ]
  if (detail.status === 'open') items.push(...form)
  else items.push({ id: 'decided', kind: 'row', label: outcome, detail: detail.decisionNote ?? undefined,
    meta: detail.decidedAt ? date(detail.decidedAt) : undefined })
  items.push({ id: 'history', kind: 'row', label: t('history.title') })
  for (const [index, event] of detail.events.entries()) {
    const who = event.actorUserId === null ? t('history.platform')
      : event.actorIsYou ? t('history.you') : t('history.anotherReviewer')
    items.push({ id: 'event-' + index, kind: 'row', label: t(`history.${event.action}`, { who }),
      meta: date(event.createdAt), detail: event.note ?? undefined })
  }
  return <AdminContent title={caseTitle(detail, t)} items={items} publish={publish} />
}
