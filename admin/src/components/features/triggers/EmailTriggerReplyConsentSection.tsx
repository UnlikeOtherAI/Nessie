import { QueryState } from '../../shared/QueryState'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { DEFAULT_EMAIL_REPLY_DURATION, useAllowEmailReplies, useEmailReplyConsent, useEmailReplyConsentAction,
  type EmailReplyDuration } from '../../../facades/triggers/email-reply-consent'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { useProjects } from '../../../facades/projects/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SectionLabel } from '../../primitives/SectionLabel'
import { fieldLabelClass } from './trigger-config'
import { emailAccountChoice, emailLabelAddress, emailStateFromTrigger } from './email-trigger-form'
import { EmailReplyDurationSelect } from './EmailReplyDurationSelect'

/**
 * Automatic replies on the owner's watch. The owner allows them with one press
 * (Save in the editor does the same); a request the agent made is answered
 * here with Allow or Decline. Approval is the owner's human route only.
 */
export function useReplyConsent(trigger: AgentTriggerRecord) {
  const { t, i18n } = useTranslation('emailTriggerReplies')
  const email = emailStateFromTrigger(trigger)
  const senderAccount = email?.senderAccount
  const permission = useEmailReplyConsent(trigger.id)
  const action = useEmailReplyConsentAction(trigger.id)
  const allow = useAllowEmailReplies()
  const options = useEmailTriggerSetupOptions(trigger.agentId ?? undefined, Boolean(email))
  const projects = useProjects(Boolean(senderAccount))
  const [projectId, setProjectId] = useState('')
  const [duration, setDuration] = useState<EmailReplyDuration>(DEFAULT_EMAIL_REPLY_DURATION)
  const error = allow.error ?? action.error
  const conflict = error instanceof ApiClientError && error.code === 'EMAIL_REPLY_PERMISSION_EXISTS'
  const details = error instanceof ApiClientError && conflict ? error.details as { reviewUrl?: unknown } : null
  const reviewUrl = typeof details?.reviewUrl === 'string'
    && /^\/admin\/automations\/triggers\/[a-f0-9-]{36}$/.test(details.reviewUrl) ? details.reviewUrl : null
  const current = permission.data?.requests.find(row => row.state === 'active' || row.state === 'pending')
    ?? permission.data?.requests[0]
  const choice = email ? emailAccountChoice(email, options.data) : undefined
  const correspondent = senderAccount && options.data?.correspondents.find(row =>
    row.account.id === senderAccount.id && row.account.kind === senderAccount.kind)
  const pending = current?.state === 'pending' ? current : null
  const canApprove = permission.data?.canApprove ?? false
  // A request that is allowed or waiting shows its own reviewed terms; otherwise the watch as it is now.
  const live = current && ['active', 'pending'].includes(current.state) ? current : null
  const off = Boolean(permission.data) && !live
  const from = live?.scope.accountAddress
    ?? (choice ? emailLabelAddress(choice.label) : current?.scope.accountAddress)
  const to = live?.scope.senderAddress
    ?? (correspondent ? emailLabelAddress(correspondent.label) : current?.scope.senderAddress)
  const instructions = live?.scope.instructions
    ?? (typeof trigger.config?.prompt === 'string' && trigger.config.prompt ? trigger.config.prompt : null)
  const busy = action.isPending || allow.isPending
  // One error at a time: a new press clears the previous one's refusal.
  const press = (run: () => void) => () => { action.reset(); allow.reset(); run() }
  const stateLabel = { active: t('active'), expired: t('expired'), revoked: t('revoked'), unavailable: t('unavailable') }
  const rows = current ? [
    ...(current.state === 'pending' ? [] : [['state', stateLabel[current.state]] as const]),
    ...(current.state === 'active' ? [['expires', current.expiresAt
      ? new Date(current.expiresAt).toLocaleString(i18n.resolvedLanguage) : t('durationforever')] as const] : []),
    ...(live?.projectName ? [['project', live.projectName] as const] : []),
  ] : []
  return { t, permission, error, conflict, reviewUrl, pending, current, from, to, rows, instructions, canApprove,
    busy, setDuration, duration, press, action, off, senderAccount, projectId, setProjectId, projects, allow }
}

export const EmailTriggerReplyConsentSection = ({ trigger, agentName }: {
  trigger: AgentTriggerRecord; agentName: string
}) => {
  const { t, permission, error, conflict, reviewUrl, pending, current, from, to, rows, instructions, canApprove,
    busy, setDuration, duration, press, action, off, senderAccount, projectId, setProjectId, projects, allow } =
    useReplyConsent(trigger)
  return <section className="grid gap-3" aria-labelledby="email-reply-permission-title">
    <SectionLabel as="h2" id="email-reply-permission-title">{t('title')}</SectionLabel>
    <div className="grid gap-3" role={permission.isError ? 'alert' : undefined}>
      <QueryState query={permission} errorLabel={formErrorMessage(permission.error, t('readFailed'))}
        loadingLabel={t('loading')}>{() => <>
          {error ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
            {conflict ? t('conflict') : formErrorMessage(error, t('failed'))}
            {reviewUrl ? <Link className="ml-2 underline" to={reviewUrl}>{t('reviewExisting')}</Link> : null}
          </p> : null}
          {pending ? <p className="text-sm font-medium">
            {t('asked', { agent: agentName, sender: pending.scope.senderAddress })}</p>
            : permission.data && !current ? <p className="text-sm text-[color:var(--tx3)]">{t('none')}</p> : null}
          {from && to ? <p className="text-sm text-[color:var(--tx2)]">
            {t('scope', { agent: agentName, sender: to, account: from })}
          </p> : null}
          {rows.length ? <dl className="grid gap-2 text-sm">
            {rows.map(([key, value]) => <div className="grid gap-1 sm:grid-cols-[9rem_1fr]" key={key}>
              <dt className="text-[color:var(--tx3)]">{t(key)}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>)}
          </dl> : null}
          {instructions ? <details><summary className="cursor-pointer text-sm">{t('instructions')}</summary>
            <p className="mt-2 whitespace-pre-wrap text-sm text-[color:var(--tx2)]">{instructions}</p>
          </details> : null}
          {pending ? <div className="grid gap-3 sm:flex sm:items-end">
            {canApprove ? <EmailReplyDurationSelect disabled={busy} id="email-reply-duration" onChange={setDuration}
              value={duration} /> : null}
            <div className="flex flex-wrap gap-2">
              {canApprove ? <button className="admin-button admin-button-primary" disabled={busy} type="button"
                onClick={press(() => action.mutate({ kind: 'approve', consentId: pending.id, duration }))}>
                {t('allowRequest')}</button> : null}
              <button className="admin-button admin-button-secondary" disabled={busy} type="button"
                onClick={press(() => action.mutate({ kind: 'revoke', consentId: pending.id }))}>{t('decline')}</button>
            </div>
          </div> : null}
          {current && ['active', 'unavailable'].includes(current.state) ? <button type="button"
            className="admin-button admin-button-secondary justify-self-start" disabled={busy}
            onClick={press(() => action.mutate({ kind: 'revoke', consentId: current.id }))}>{t('stop')}</button> : null}
          {off && senderAccount && canApprove ? <div className="grid gap-3 sm:flex sm:items-end">
            <label className="grid gap-1.5"><span className={fieldLabelClass}>{t('project')}</span>
              <select className="admin-input" disabled={busy} value={projectId}
                onChange={event => setProjectId(event.target.value)}>
                <option value="">{t('noProject')}</option>
                {(projects.data ?? []).map(project =>
                  <option value={project.id} key={project.id}>{project.name}</option>)}
              </select>
            </label>
            <EmailReplyDurationSelect disabled={busy} id="email-reply-duration"
              onChange={setDuration} value={duration} />
            <button className="admin-button admin-button-primary justify-self-start" disabled={busy} type="button"
              onClick={press(() => allow.mutate({ triggerId: trigger.id, senderAccount, duration,
                ...(projectId ? { projectId } : {}) }))}>{t('allow')}</button>
          </div> : null}
        </>}
      </QueryState>
    </div>
  </section>
}
