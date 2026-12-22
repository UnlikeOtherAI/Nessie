import { ApiClientError } from '@nessie/client-core'
import { agentPackageLead, AgentPackageImportReportSchema, type AgentTemplateDetail } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  useAgentTemplate, useCheckAgentTemplate, useDiscardAgentTemplate, useDownloadAgentTemplate,
  usePublishAgentTemplate, useWithdrawAgentTemplate, agentTemplateProblems,
} from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { AGENT_TEMPLATES_PATH, agentTemplatePublishBlock, agentTemplateState } from '../../../components/features/agent-templates/agent-template-view'
import { AdminContent, useAdminList } from './AdminContent'
import { TemplateOffer } from './TemplateOffer'
import { useTemplateDialogs } from './useTemplateDialogs'
import { useTemplateReview } from './useTemplateReview'

const tabs = ['team', 'listing', 'after', 'check', 'changes'] as const

export default function Template({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const key = useLocation().pathname.split('/').at(-1)
  const query = useAgentTemplate(key, true)
  const { state } = useAdminList()
  const missing = query.error instanceof ApiClientError && query.error.status === 404
  if (query.data && query.data.key === key && !query.isPlaceholderData && !query.isError) {
    return <Detail key={key} detail={query.data} publish={publish} />
  }
  return <AdminContent publish={publish} title={t('templates.title')}
    items={state(query, t(missing ? 'templates.notFound' : 'templates.loadError'))
      ?? [{ kind: 'empty', id: 'missing', label: t('templates.notFound') }]} />
}

function Detail({ detail, publish }: AdminPublisher & { detail: AgentTemplateDetail }) {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const navigate = useOpenRoute()
  const location = useLocation()
  const [tab, select] = useTabParam('tab', tabs, 'team')
  const { key, draft, live, revision, hasBuiltIn } = detail
  const title = agentPackageLead(draft).name
  const review = useTemplateReview(detail)
  const dialogs = useTemplateDialogs(title)
  const check = useCheckAgentTemplate(key)
  const release = usePublishAgentTemplate(key)
  const withdraw = useWithdrawAgentTemplate(key)
  const discard = useDiscardAgentTemplate(key)
  const download = useDownloadAgentTemplate()
  const [confirm, setConfirm] = useState<{ kind: 'publish' | 'withdraw' | 'discard'; revision: number }>()
  const busy = check.isPending || release.isPending || withdraw.isPending || discard.isPending || download.isPending
  const block = agentTemplatePublishBlock(detail)
  const reset = () => {
    check.reset()
    release.reset()
    withdraw.reset()
    discard.reset()
    download.reset()
  }
  const teamsGet = live === 'published' ? t('templates.teamsGet.published', {
    date: detail.publishedAt ? dates.date(detail.publishedAt) : '', number: detail.publishedNumber,
  }) : live === 'shipped' ? t('templates.teamsGet.shipped')
    : draft.placement === 'sub_agent' ? t('templates.teamsGet.noneSubAgent')
      : t(draft.interface === 'family' ? 'templates.teamsGet.noneStoreFamily' : 'templates.teamsGet.noneStoreWork')
  const items: AdminItem[] = [
    { id: 'state', kind: 'row', label: t(`templates.state.${agentTemplateState(detail)}`), detail: teamsGet },
    { id: 'summary', kind: 'row', label: draft.summary },
  ]
  if (block === null) {
    items.push({ id: 'ready', kind: 'notice', tone: 'success', label: t('templates.block.ready') },
      { id: 'publish', kind: 'button', primary: true, disabled: busy,
        label: t(release.isPending ? 'templates.publishing' : 'templates.publish'),
        run: () => setConfirm({ kind: 'publish', revision }) })
  } else if (block !== 'nothing_to_publish') {
    const failed = block !== 'not_checked' && block !== 'checking' && block !== 'check_could_not_finish'
    items.push({ id: 'block', kind: 'notice', tone: failed ? 'danger' : undefined, label: t(`templates.block.${block}`) })
    if (failed && tab !== 'check') items.push({ id: 'see', kind: 'button', label: t('templates.check.see'),
      run: () => select('check') })
  }
  if (revision && block !== 'checking' && (tab === 'check' || block === 'not_checked' || block === 'check_could_not_finish')) {
    items.push({ id: 'run-check', kind: 'button', label: t(detail.check ? 'templates.check.again' : 'templates.check.run'),
      disabled: busy, primary: block !== null, run: () => { reset(); check.mutate(revision) } })
  }
  const state = location.state as { importReport?: unknown } | null
  const report = AgentPackageImportReportSchema.safeParse(state?.importReport)
  if (report.success) {
    for (const skill of report.data.skills) items.push({ kind: 'row', id: 'imported-' + skill.slug,
      label: t(`templates.imported.skill.${skill.state}`, { name: skill.name }),
      detail: skill.state === 'added' ? t('templates.check.openSkill') : undefined,
      run: skill.state === 'added' ? review.skill(skill.skillId) : undefined })
    if (report.data.portraits.length) items.push({ kind: 'notice', id: 'pictures',
      label: t('templates.imported.picturesFor', {
        names: report.data.portraits.map(row => review.name(row.agentId)).join(', '),
      }) })
  }
  const error = release.error ?? check.error ?? withdraw.error ?? discard.error ?? download.error
  if (error) items.push({ id: 'action-error', kind: 'notice', tone: 'danger',
    label: agentTemplateProblems(error).join('\n') || formErrorMessage(error, t('templates.actionFailed')) })
  if (release.isSuccess) items.push({ id: 'published', kind: 'notice', tone: 'success',
    label: t('templates.published', { name: title }) })
  const withdrawLabel = t(hasBuiltIn ? 'templates.backToShipped' : 'templates.stopOffering')
  const more = [{ id: 'download', label: t('templates.download'), run: () => { reset(); download.mutate(key) } }]
  if (live === 'published') more.push({ id: 'withdraw', label: withdrawLabel,
    run: () => setConfirm({ kind: 'withdraw', revision }) })
  else if (revision) more.push({ id: 'discard', label: t('templates.discard'),
    run: () => setConfirm({ kind: 'discard', revision }) })
  if (!busy) items.push({ id: 'more', kind: 'row', label: t('templates.more'),
    choices: more.map(action => ({ ...action, danger: action.id !== 'download' })) }, ...dialogs.actions)
  items.push({ id: 'tabs', kind: 'tabs', label: t('templates.tabs.label'), selected: tab,
    choices: tabs.map(id => ({ id, label: t(`templates.tabs.${id}`), run: () => select(id) })) })
  let sheet: AdminSheet | undefined = dialogs.sheet
  if (confirm && confirm.revision === revision && (confirm.kind !== 'publish' || block === null)) {
    const { kind } = confirm
    const close = () => setConfirm(undefined)
    const label = kind === 'publish' ? t('templates.publish') : kind === 'discard' ? t('templates.discard') : withdrawLabel
    const message = kind === 'publish' ? 'publish' : kind === 'discard' ? hasBuiltIn ? 'discardBuiltIn' : 'discard'
      : hasBuiltIn ? 'backToShipped' : 'stopOffering'
    const run = () => {
      reset()
      close()
      if (kind === 'publish') release.mutate(revision)
      else if (kind === 'withdraw') withdraw.mutate(undefined)
      else discard.mutate(undefined, { onSuccess: result => {
        if (!result.remains) void navigate(AGENT_TEMPLATES_PATH, { replace: true })
      } })
    }
    sheet = { title: kind === 'publish' ? t('templates.confirm.publishTitle') : label, close, items: [
      { id: 'warning', kind: 'notice', label: t(`templates.confirm.${message}`, { name: title }), tone: 'warning' },
      { id: 'confirm', kind: 'button', label, primary: true, danger: kind !== 'publish', disabled: busy, run },
      { id: 'cancel', kind: 'button', label: t('templates.cancel'), run: close },
    ] }
  }
  if (tab === 'listing' || tab === 'after') return <TemplateOffer key={tab} tab={tab} initial={detail}
    publish={publish} screen={{ title, items, sheet }} />
  items.push(...(tab === 'team' ? review.team() : tab === 'check'
    ? review.findings(() => select('after')) : review.differences()))
  return <AdminContent publish={publish} title={title} items={items} sheet={sheet} />
}
