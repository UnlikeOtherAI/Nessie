import { isEditableAgentListingVersion, type AgentStoreVersionDetail } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAgentStoreVersionActions } from '../../../facades/agent-store/publish-hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useToasts } from '../../../providers/ToastProvider'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { agentListingHref } from '../../../components/features/agent-store/agent-store-view'
import { groupPublishItems, publishItemMark } from '../../../components/features/agent-store/publish/publish-view'
import { usePublishLabels, usePublishSummary } from '../../../components/features/agent-store/publish/usePublishSummary'
import { AdminContent } from './AdminContent'
import { PublishReader } from './PublishReader'

const views = ['prepared', 'changes'] as const

export function PublishReview({ version, publish }: AdminPublisher & { version: AgentStoreVersionDetail }) {
  const { t, gate, audienceLabel, failure, included, removed, todo, ready, blockerLabel } = usePublishSummary(version)
  const { groupLabel, markLabel } = usePublishLabels()
  const { t: common } = useTranslation('common')
  const { pushToast } = useToasts()
  const dates = useStoreDates()
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const selected = new URLSearchParams(useLocation().search).get('item')
  const [show, selectShow, , update] = useTabParam('show', views, 'prepared')
  const [confirm, ask] = useState<'change' | 'discard' | null>(null)
  const [error, warn] = useState<string | null>(null)
  const actions = useAgentStoreVersionActions(version.id)
  const busy = Object.values(actions).some(action => action.isPending)
  const fail = (fallback: string) => (cause: unknown) => warn(agentStoreErrorMessage(cause, t, fallback))
  const editable = isEditableAgentListingVersion(version.status)
  const preparing = version.status === 'preparing'
  const failed = version.status === 'failed'
  const title = t('publish.title', { name: version.agentName })
  const items: AdminItem[] = []
  const feedback = () => {
    if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  }
  if (version.status === 'in_review') {
    items.push({ id: 'waiting', kind: 'row', label: t('publish.waitingTitle'),
      detail: t('publish.waitingBody', { date: version.submittedAt ? dates.date(version.submittedAt) : '' }) },
    { id: 'listing', kind: 'button', primary: true, label: t('publish.openListing'),
      run: () => void open(agentListingHref(version.slug) + '?tab=manage') },
    { id: 'take-back', kind: 'button', disabled: busy, label: t('publish.takeBack'), run: () => {
      warn(null)
      actions.takeBack.mutate(undefined, { onError: fail(t('publish.takeBackError')) })
    } })
    feedback()
    return <AdminContent title={title} items={items} publish={publish} />
  }
  items.push({ id: 'step', kind: 'notice', label: t('publish.step2') })
  if (preparing) items.push({ id: 'progress', kind: 'loading', label: t('publish.stripPreparing', version.progress) })
  else if (failed) {
    items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: [t('publish.stripFailed'), failure].join(' ') },
      { id: 'retry', kind: 'button', disabled: busy, label: t('publish.prepareAgain'), run: () => {
        warn(null)
        actions.prepareAgain.mutate(undefined, { onError: fail(t('publish.prepareError')) })
      } })
  } else {
    items.push({ id: 'summary', kind: 'notice', tone: gate.ready ? 'success' : 'warning',
      label: [t('publish.stripItems', { count: included }), removed && t('publish.stripRemoved', { count: removed }),
        gate.ready ? ready : todo.join(' · ')].filter(Boolean).join(' · ') })
    if (!gate.ready && gate.blockers.length) items.push({ id: 'blockers', kind: 'notice',
      label: t('publish.gateFirst', { list: gate.blockers.map(blockerLabel).join(', ') }) })
    if (version.reviewNote) items.push({ id: 'review-note', kind: 'row', label: t('publish.reviewNote'),
      detail: version.reviewNote })
    if (editable && !busy && version.audiences.length > 1) items.push({ id: 'audience', kind: 'select',
      label: t('publish.audienceHeading'), selected: version.audience, choices: version.audiences.map(audience => ({
        id: audience, label: audienceLabel[audience], run: () => {
          warn(null)
          actions.patchVersion.mutate({ audience }, { onError: fail(t('publish.saveError')) })
        },
      })) })
    else items.push({ id: 'audience', kind: 'row', label: t('publish.audienceHeading'), detail: audienceLabel[version.audience] })
  }
  if (!failed) {
    for (const group of groupPublishItems(version.items)) {
      items.push({ id: group.group, kind: 'row', label: groupLabel[group.group] })
      for (const item of group.items) items.push({ id: 'item-' + item.id, kind: 'row',
        label: item.kind === 'listing' ? t('publish.listingItemTitle') : item.title, detail: markLabel[publishItemMark(item)],
        run: busy ? undefined : () => update(params => params.set('item', item.id)) })
    }
  }
  feedback()
  const publishLabel = {
    global: t('publish.publishGlobal'), organization: t('publish.publishOrganization'), team: t('publish.publishTeam'),
  }
  if (editable || preparing) items.push({ id: 'publish', kind: 'button', primary: true,
    disabled: busy || !editable || !gate.ready || !version.audiences.includes(version.audience),
    label: actions.publish.isPending ? t('publish.publishing') : publishLabel[version.audience],
    run: () => {
      warn(null)
      actions.publish.mutate(undefined, { onError: fail(t('publish.publishError')), onSuccess: result => {
        const name = version.listing.name
        pushToast({ title: name, body: t(result.status === 'published' ? 'publish.listedToast' : 'publish.sentToast', { name }) })
        if (result.status === 'published') void open(agentListingHref(result.slug) + '?tab=manage', { replace: true })
      } })
    } })
  if (editable || failed) items.push({ id: 'change', kind: 'button', label: t('publish.changeShared'),
    disabled: busy, run: () => { warn(null); ask('change') } })
  items.push({ id: 'discard', kind: 'button', danger: true, label: t('publish.discard'),
    disabled: busy, run: () => { warn(null); ask('discard') } })
  const selectedItem = version.items.find(item => item.id === selected)
  if (selectedItem && !failed) return <PublishReader key={selectedItem.id} publish={publish} title={title} items={items}
    version={version} item={selectedItem} show={show} selectShow={selectShow}
    close={() => update(params => params.delete('item'))} />
  let sheet: AdminSheet | undefined
  if (confirm) {
    const change = confirm === 'change'
    const close = () => { if (!busy) ask(null) }
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
      label: t(change ? 'publish.changeSharedBody' : 'publish.discardBody') }]
    if (error) body.push({ id: 'discard-error', kind: 'notice', label: error, tone: 'danger' })
    body.push({ id: 'confirm', kind: 'button', disabled: busy, danger: true,
      label: t(change ? 'publish.changeSharedConfirm' : 'publish.discardConfirm'), run: () => {
        warn(null)
        actions.discard.mutate(undefined, { onError: fail(t('publish.discardError')), onSuccess: () => {
          ask(null)
          if (change) return
          const fallback = '/admin/agents/' + version.agentId
          if (navigation) navigation.back({ fallback, returnTo: null })
          else void open(fallback)
        } })
      } }, { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close })
    sheet = { title: t(change ? 'publish.changeSharedTitle' : 'publish.discardTitle'), items: body, close }
  }
  return <AdminContent title={title} items={items} sheet={sheet} publish={publish} />
}
