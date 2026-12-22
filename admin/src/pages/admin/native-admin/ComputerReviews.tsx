import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { executorWholeSuiteOperationKeys } from '@nessie/schemas'
import type { ExecutorDescriptorRevisionView } from '../../../facades/executors/local-mcp'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { describeExecutorCodingAgents, describeExecutorCodingMerge,
  describeExecutorCodingSessionQuota } from '../../../components/features/executors/ExecutorCodingAgents'
import { useComputerDrafts, type ExecutorDraftsListProps } from '../../../components/features/executors/ExecutorDraftsDialog'
import { useComputerAccessReview, usePromotionReview,
  type ExecutorAccessChangeDialogProps, type ExecutorPromotionDialogProps } from '../../../components/features/executors/ExecutorReviewDialogs'
import { reviewedDescriptorRevision } from '../../../components/features/executors/ExecutorReviewedPolicy'
import { executorOperationLabel } from '../../../components/features/executors/executor-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type ReviewFrame = { frame: AccountFrame }

export function Review({ frame, title, items, onClose, pending }: ReviewFrame & {
  title: string; items: AdminItem[]; onClose: () => void; pending: boolean
}) {
  const { t: common } = useTranslation('common')
  const close = () => { if (!pending) onClose() }
  const exit: AdminItem = { id: 'exit', kind: 'button', label: common('close'), run: close, disabled: pending }
  return <AdminContent {...frame} sheet={{ title, items: [...items, exit], close }} />
}

export function ComputerDrafts(props: ReviewFrame & ExecutorDraftsListProps & { onClose: () => void }) {
  const { t, i18n, reviewsQuery, prepare, error, reviews, executorNames, preparePromotion } = useComputerDrafts(props)
  const { state } = useAdminList()
  const status = state(reviewsQuery, t('drafts.loadFailed'))
  const items: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('drafts.description') }]
  if (error) items.push({ id: 'failure', kind: 'notice', label: error, tone: 'danger' })
  if (status) items.push(...status)
  else if (!reviews.length) items.push({ id: 'empty', kind: 'empty',
    label: t(props.executorId ? 'drafts.emptyComputer' : 'drafts.empty') })
  else for (const review of reviews) {
    const time = new Date(review.acknowledgedAt)
    const computer = executorNames.get(review.executorId) ?? t('drafts.computer')
    items.push({ id: review.commandId, kind: 'row', label: computer + ' · ' + t('drafts.change', { count: review.changes.length }),
      detail: Number.isNaN(time.getTime()) ? t('drafts.reviewed')
        : t('drafts.reviewedAt', { time: time.toLocaleString(i18n.resolvedLanguage ?? i18n.language) }) },
    { id: 'apply-' + review.commandId, kind: 'button', disabled: prepare.isPending,
      label: prepare.isPending && prepare.variables?.reviewCommandId === review.commandId ? t('drafts.preparing') : t('drafts.apply'),
      run: () => void preparePromotion(review.commandId) })
  }
  return <Review frame={props.frame} title={t('drafts.title')} items={items}
    onClose={props.onClose} pending={prepare.isPending} />
}

const password = (label: string): AdminItem =>
  ({ id: 'password', kind: 'secret', label, form: 'verify', required: true })

export function ComputerPromotion(props: ReviewFrame & ExecutorPromotionDialogProps) {
  const { t, i18n, promotionQuery, promotion, close, confirm, reject, error, pending } = usePromotionReview(props)
  const { state } = useAdminList()
  const status = state(promotionQuery, t('review.promotionLoadFailed'))
  const items: AdminItem[] = status ?? []
  if (promotion && !status) {
    items.push({ id: 'summary', kind: 'row', label: t('review.promotionDescription'),
      detail: t('review.promotionSummary', { count: promotion.changeCount,
        expires: new Date(promotion.expiresAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) }),
      meta: promotion.manifestDigest })
    if (!props.confirmationToken) items.push({ id: 'missing', kind: 'notice',
      label: t('review.missingPromotion'), tone: 'danger' })
    else {
      if (error) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
      items.push(password(t('review.currentPassword')),
        { id: 'confirm', kind: 'submit', label: t('review.confirmPromotion'), form: 'verify',
          disabled: pending, primary: true, run: fields => confirm(fields.password!) },
        { id: 'reject', kind: 'button', label: t('review.reject'), disabled: pending, run: reject })
    }
  }
  return <Review frame={props.frame} title={t('review.promotionTitle')} items={items} onClose={close} pending={pending} />
}

function usePermissionItems() {
  const { t: page } = useTranslation('computerPage')
  return (revision: ExecutorDescriptorRevisionView, whole: boolean) => {
    const { operationKeys, codingSessions, workspaceFolders, commandAllowlist, mcpServers } = revision
    const keys = whole ? executorWholeSuiteOperationKeys(operationKeys) : operationKeys
    const items: AdminItem[] = []
    const line = (id: string, label: string, detail?: string) => items.push({ id, kind: 'row', label, detail })
    for (const key of keys) line('op-' + key, executorOperationLabel(key))
    line('folders', page('overview.folders'), workspaceFolders?.join(', ')
      ?? page('localApps.folder'))
    if (workspaceFolders && workspaceFolders.length > 1 && keys.some(key =>
      ['command.run', 'coding.launch', 'coding.observe'].includes(key))) {
      line('choose-folder', page('localApps.choose'))
    }
    const apps = keys.some(key => key === 'mcp.tools' || key === 'mcp.call')
    if (mcpServers || apps) line('apps', page('overview.apps'), !mcpServers ? page('overview.appsNone')
      : mcpServers.join(', ') + (apps ? '' : ' · ' + page('localApps.toolsOff')))
    if (codingSessions) {
      line('coding', describeExecutorCodingAgents(codingSessions), [describeExecutorCodingSessionQuota(codingSessions),
        describeExecutorCodingMerge(codingSessions), codingSessions.environmentNames.join(', '),
        page('localApps.user'), codingSessions.configDigest]
        .filter(Boolean).join('\n'))
    }
    const runs = keys.includes('command.run')
    if (commandAllowlist || runs) line('programs', page('overview.programs'), !commandAllowlist
      ? page('overview.programsNone') : commandAllowlist.join(', ') + (runs ? '' : ' · ' + page('localApps.runOff')))
    if (keys.includes('browser.open')) line('browser', page('localApps.sites'))
    if (keys.includes('coding.launch')) line('isolated', page('localApps.isolated'))
    if (whole && operationKeys.includes('workspace.promote')) {
      line('human', page('localApps.approval'))
    }
    return items
  }
}

export function ComputerAccessReview(props: ReviewFrame & ExecutorAccessChangeDialogProps) {
  const { t, changeQuery, change, confirm, reject, close, error, pending, sso, verification, twoFactorRequired,
    policyFound, grantReady, unavailable, revisions, copy, canConfirm, confirmLabel, resend, latest, invalid } =
    useComputerAccessReview(props)
  const { state } = useAdminList()
  const permissions = usePermissionItems()
  const [badCode, setBadCode] = useState(false)
  const status = state(changeQuery, t('review.loadFailed'))
  const items: AdminItem[] = status ?? []
  const warning = (id: string, label: string) => items.push({ id, kind: 'notice', tone: 'danger', label })
  if (change && !status) {
    items.push({ id: 'description', kind: 'notice', label: copy.description })
    const terms = change.change
    const revision = reviewedDescriptorRevision(terms)
    const policy = revisions?.find(candidate => candidate.revision === revision)
    if (policy) items.push(...permissions(policy, false))
    const whole = ['agent_executor_access', 'agent_executor_grant'].includes(String(terms.kind)) && terms.state === 'allowed'
    if (whole && grantReady && latest) items.push(...permissions(latest, true))
    if (!policyFound || !grantReady) warning('permissions', t('review.permissionsUnavailable'))
    if (unavailable) warning('unsupported', t('review.verificationUnsupported'))
    if (!props.confirmationToken) warning('missing', t('review.missingAccess'))
    else if (change.status === 'pending') {
      const requiresPassword = change.requiresFreshVerification && !unavailable && !sso
      if (canConfirm && requiresPassword) items.push(password(t('review.currentPassword')))
      if (canConfirm && sso) {
        items.push({ id: 'verify', kind: 'notice', label: t(verification ? 'review.sentCode' : 'review.verifyDescription') })
        if (verification) {
          items.push({ id: 'email', kind: 'secret', form: 'verify', label: t('review.emailCode'), limit: 6, required: true })
          if (twoFactorRequired) items.push({ id: 'factor', kind: 'secret', form: 'verify',
            label: t('review.authenticatorCode'), limit: 6, required: true })
          items.push({ id: 'resend', kind: 'button', label: t('review.resend'), disabled: pending,
            run: () => { setBadCode(false); resend() } })
        }
      }
      if (error || badCode) warning('failed', error || t('review.confirmFailed'))
      if (requiresPassword || (sso && verification)) items.push({
        id: 'approve', kind: 'submit', form: 'verify', label: confirmLabel, primary: true, disabled: !canConfirm,
        run: fields => {
          const entry = verification && { ...verification, code: fields.email!,
            ...(twoFactorRequired ? { twoFactorCode: fields.factor! } : {}) }
          setBadCode(invalid(entry))
          if (!invalid(entry)) confirm(fields.password, entry)
        },
      })
      else items.push({ id: 'confirm', kind: 'button', primary: true, disabled: !canConfirm,
        label: confirmLabel, run: () => confirm() })
      items.push({ id: 'reject', kind: 'button', label: t('review.cancelChange'), disabled: pending, run: reject })
    }
  }
  return <Review frame={props.frame} title={copy.title} items={items} onClose={close} pending={pending} />
}
