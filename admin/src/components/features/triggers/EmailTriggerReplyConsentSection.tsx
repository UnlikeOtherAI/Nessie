import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import type { EmailTriggerAccountReference } from '@nessie/schemas'
import { useEmailReplyConsent, useEmailReplyConsentAction } from '../../../facades/triggers/email-reply-consent'
import { useProjects } from '../../../facades/projects/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SectionLabel } from '../../primitives/SectionLabel'
import { fieldLabelClass } from './trigger-config'

type Duration = '10m' | 'today' | '30d' | 'forever'
export const EmailTriggerReplyConsentSection = ({ triggerId, senderAccount }: {
  triggerId: string; senderAccount?: EmailTriggerAccountReference
}) => {
  const { t, i18n } = useTranslation('emailTriggerReplies')
  const permission = useEmailReplyConsent(triggerId)
  const action = useEmailReplyConsentAction(triggerId)
  const projects = useProjects(Boolean(senderAccount))
  const [projectId, setProjectId] = useState('')
  const [duration, setDuration] = useState<Duration>('10m')
  const conflict = action.error instanceof ApiClientError && action.error.code === 'EMAIL_REPLY_PERMISSION_EXISTS'
  const details = action.error instanceof ApiClientError && conflict
    ? action.error.details as { reviewUrl?: unknown } : null
  const reviewUrl = typeof details?.reviewUrl === 'string'
    && /^\/admin\/automations\/triggers\/[a-f0-9-]{36}$/.test(details.reviewUrl) ? details.reviewUrl : null
  const current = permission.data?.requests.find(row => row.state === 'active' || row.state === 'pending')
    ?? permission.data?.requests[0]
  return <section className="grid gap-3" aria-labelledby="email-reply-permission-title">
    <SectionLabel as="h2" id="email-reply-permission-title">{t('title')}</SectionLabel>
    <p className="text-sm text-[color:var(--tx2)]">{t('explanation')}</p>
    {permission.isPending ? <p>{t('loading')}</p> : null}
    {permission.error || action.error ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
      {conflict ? t('conflict') : formErrorMessage(action.error ?? permission.error, t('failed'))}
      {reviewUrl ? <Link className="ml-2 underline" to={reviewUrl}>{t('reviewExisting')}</Link> : null}</p> : null}
    {current ? <>
      <dl className="grid gap-2 text-sm">
        {[['from', current.scope.accountAddress], ['onlyReplyTo', current.scope.senderAddress],
          ['project', current.projectName ?? t('noProject')], ['state', t(`${current.state}`)],
          ...(current.state !== 'pending' ? [['expires', current.expiresAt
            ? new Date(current.expiresAt).toLocaleString(i18n.resolvedLanguage) : t('durationforever')]] : []),
        ].map(([key, value]) => <div className="grid gap-1 sm:grid-cols-[9rem_1fr]" key={key}>
          <dt className="text-[color:var(--tx3)]">{t(`${key}`)}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>)}
      </dl>
      <details><summary className="cursor-pointer text-sm">{t('instructions')}</summary>
        <p className="mt-2 whitespace-pre-wrap text-sm text-[color:var(--tx2)]">{current.scope.instructions}</p>
      </details>
      {current.state === 'pending' && permission.data?.canApprove ? <div className="grid gap-3 sm:flex sm:items-end">
        <label className="grid gap-1"><span className={fieldLabelClass}>{t('duration')}</span>
          <select className="admin-input" value={duration} onChange={event => setDuration(event.target.value as Duration)}>
            {(['10m', 'today', '30d', 'forever'] as const).map(value =>
              <option value={value} key={value}>{t(`duration${value}`)}</option>)}
          </select>
        </label>
        <button type="button" className="admin-button admin-button-primary" disabled={action.isPending}
          onClick={() => action.mutate({ kind: 'approve', consentId: current.id, duration })}>
          {t('allow')}</button>
      </div> : null}
      {['pending', 'active', 'unavailable'].includes(current.state) ? <button type="button"
        className="admin-button admin-button-secondary justify-self-start" disabled={action.isPending}
        onClick={() => action.mutate({ kind: 'revoke', consentId: current.id })}>{t('stop')}</button> : null}
    </> : <p className="text-sm text-[color:var(--tx3)]">{t('none')}</p>}
    {senderAccount && !current || senderAccount && current && !['active', 'pending'].includes(current.state) ?
      <div className="grid gap-3">
        <label className="grid gap-1"><span className={fieldLabelClass}>{t('project')}</span>
          <select className="admin-input" value={projectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">{t('noProject')}</option>
            {(projects.data ?? []).map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
          </select>
        </label>
        <button type="button" className="admin-button admin-button-secondary justify-self-start"
          disabled={action.isPending || permission.isPending || Boolean(permission.error)}
          onClick={() => action.mutate({ kind: 'request', senderAccount,
            ...(projectId ? { projectId } : {}) })}>{t('prepare')}</button>
      </div> : null}
  </section>
}
