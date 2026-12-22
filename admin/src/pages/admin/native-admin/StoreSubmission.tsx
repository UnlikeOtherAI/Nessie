import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { AgentStoreSubmissionDetail } from '@nessie/schemas'
import { useAgentStoreSubmission, useAgentStoreSubmissionItem } from '../../../facades/agent-store/review-hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useTabParam } from '../../../navigation/useTabParam'
import { agentStoreErrorCode } from '../../../components/features/agent-store/agent-store-errors'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { useStoreFindings } from './StoreFindings'
import { instructionsOpened } from '../../../components/features/agent-store/review/review-instructions'
import { AdminContent, useAdminList } from './AdminContent'
import { useListingReader } from './useListingReader'
import { useReviewDecision } from './useReviewDecision'

const tabs = ['about', 'inside', 'checks'] as const

export default function StoreSubmission({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const versionId = useLocation().pathname.split('/').at(-1)
  const query = useAgentStoreSubmission(versionId, true)
  const { state } = useAdminList()
  const missing = agentStoreErrorCode(query.error) === 'AGENT_STORE_VERSION_NOT_FOUND'
  const pending = state(query, t('review.submissionLoadError'))
  if (!pending && query.data && query.data.versionId === versionId && !query.isPlaceholderData) {
    return <Submission key={versionId} data={query.data} publish={publish} />
  }
  const items: AdminItem[] = missing ? [{ id: 'missing', kind: 'empty', label: t('review.submissionNotFound') }]
    : pending ?? [{ id: 'loading', kind: 'loading' }]
  return <AdminContent title={t('review.title')} items={items} publish={publish} />
}

function Submission({ data, publish }: AdminPublisher & { data: AgentStoreSubmissionDetail }) {
  const { t } = useTranslation('agentStore')
  const { t: common } = useTranslation('common')
  const dates = useStoreDates()
  const { state } = useAdminList()
  const [tab, select, , update] = useTabParam('tab', tabs, 'about', { clears: ['group', 'item'] })
  const params = new URLSearchParams(useLocation().search)
  const reader = useListingReader(data.listing, focus => update(search => {
    search.set('tab', 'inside')
    search.delete('item')
    search.delete('group')
    if ('item' in focus) search.set('item', focus.item)
    else search.set('group', focus.group)
  }))
  const item = tab === 'inside' ? data.items.find(entry => entry.id === params.get('item')) : undefined
  const detail = useAgentStoreSubmissionItem(data.versionId, item?.id)
  // Never count a previous item's placeholder or a failed read towards approval.
  const content = item && !detail.isError && !detail.isPlaceholderData && detail.data?.id === item.id
    ? detail.data : undefined
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const read = content?.id
  useLayoutEffect(() => {
    if (read) setOpened(current => current.has(read) ? current : new Set(current).add(read))
  }, [read])
  const decision = useReviewDecision(data, instructionsOpened(data.items, opened))
  const items: AdminItem[] = [{ id: 'submission', kind: 'notice', label: t('review.sentBy', {
    date: dates.date(data.submittedAt), number: data.number, organization: data.organizationName,
    person: data.publisherName,
  }) }]
  if (data.status !== 'in_review') items.push({ id: 'decided', kind: 'notice', label: t('review.alreadyDecided') })
  items.push(...reader.header, { id: 'tabs', kind: 'tabs', label: t('listing.tabsLabel'), selected: tab,
    choices: [
      { id: 'about', label: t('listing.tabAbout'), run: () => select('about') },
      { id: 'inside', label: t('listing.tabInside'), run: () => select('inside') },
      { id: 'checks', label: t('listing.tabChecks'), run: () => select('checks') },
    ] })
  if (tab === 'inside') items.push(...reader.inside(data.items, params.get('group'),
    entry => entry.findings.length ? String(entry.findings.length) : undefined))
  else items.push(...(tab === 'about' ? reader.about() : reader.checkItems()))
  items.push(...decision.items)
  let sheet: AdminSheet | undefined = decision.sheet
  const findings = useStoreFindings()
  if (item) {
    const close = () => { findings.reset(); update(search => search.delete('item')) }
    const body: AdminItem[] = []
    sheet = { title: item.title, close, items: body }
    if (!content) {
      body.push(...state(detail, t('listing.itemLoadError')) ?? [{ id: 'loading', kind: 'loading' as const }])
    } else {
      if (content.findings.length) body.push({ id: 'heading', kind: 'row', label: t('review.keptHeading') })
      body.push(...findings.rows(content.findings, content.text))
      body.push({ id: 'text', kind: 'code', label: item.title, value: content.text,
        copy: common('copy'), copied: common('copied') })
    }
  }
  return <AdminContent publish={publish} title={data.listing.name} items={items} sheet={sheet} />
}
