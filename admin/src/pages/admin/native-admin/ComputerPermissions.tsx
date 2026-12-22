import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApprovalFields } from './ComputerVerification'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useExecutionDoorway, useExecutionPanel } from '../../../components/features/executors/ExecutionIssuerDoorway'
import { executionReviewStatus } from '../../../components/features/executors/ExecutionIssuerReview'
import { useExecutionIssuerReview } from '../../../components/features/executors/ExecutionIssuerReviewFlow'
import { retainedImportErrorKey, useRetainedPanel } from '../../../components/features/executors/RetainedImportPanel'
import type { AccountFrame } from './AccountSection'
import { useAdminList } from './AdminContent'
import { Review } from './ComputerReviews'
import { Grant, Issuer } from './ComputerImport'

type ExecutionProps = {
  frame: AccountFrame; executorId: string; doorway: ReturnType<typeof useExecutionDoorway>
}

export function Execution({ frame, executorId, doorway }: ExecutionProps) {
  const { t, select, invalid, context } = doorway
  const [signal, setSignal] = useState<AbortSignal>()
  useLayoutEffect(() => {
    const lifetime = new AbortController()
    setSignal(lifetime.signal)
    return () => lifetime.abort()
  }, [])
  const close = () => select(undefined, true)
  if (invalid || context.key === null) return <Review frame={frame} title={t('executionIssuer.title')}
    onClose={close} pending={false} items={[{ id: 'invalid', kind: 'notice', tone: 'danger',
      label: t('executionIssuer.invalidReview') }]} />
  return signal && !signal.aborted ? <Enrollment frame={frame} executorId={executorId}
    signal={signal} doorway={doorway} /> : null
}

function Enrollment({ frame, executorId, signal, doorway }: ExecutionProps & { signal: AbortSignal }) {
  const { t, select, id } = doorway
  const model = useExecutionPanel({ executorId, enrollmentId: id ?? undefined, signal, onSelect: select })
  const { i18n, now, computer, team, facade, request, error } = model
  const { state } = useAdminList()
  const close = () => select(undefined, true)
  const fmt = (at: string) => new Date(at).toLocaleString(i18n.language)
  const title = t('executionIssuer.title')
  const unavailable = t('executionIssuer.unavailable')
  const status = state(computer, unavailable)
  const items: AdminItem[] = status ?? []
  if (!status && computer.data) {
    if (id) return <ExecutionReview frame={frame} facade={facade} id={id}
      team={team} name={computer.data.label} close={close} />
    items.push({ id: 'name', kind: 'row', label: computer.data.label, detail: t('executionIssuer.explanation') })
    const offers = state(facade.offers, unavailable, 'offers-')
    if (offers) items.push(...offers)
    else if (!facade.offers.data?.length) items.push({ id: 'empty', kind: 'notice', label: t('executionIssuer.empty') })
    else for (const row of facade.offers.data) {
      items.push({ id: 'offer-' + row.offerId, kind: 'row', label: t('executionIssuer.candidate'), detail: fmt(row.expiresAt) },
        { id: 'request-' + row.offerId, kind: 'button', label: t('executionIssuer.request'),
          disabled: facade.request.isPending || Date.parse(row.expiresAt) <= now, run: () => request(row.offerId) })
    }
    if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: error })
    const enrollments = state(facade.enrollments, unavailable, 'permissions-')
    items.push({ id: 'permissions', kind: 'row', label: t('executionIssuer.permissions') })
    if (enrollments) items.push(...enrollments)
    else if (!facade.enrollments.data?.length) items.push({ id: 'none', kind: 'notice', label: t('executionIssuer.noPermissions') })
    else for (const row of facade.enrollments.data) items.push({ id: row.enrollmentId, kind: 'row',
      label: t(`executionIssuer.status.${row.status}`), detail: fmt(row.expiresAt),
      run: () => select(row.enrollmentId) })
  }
  return <Review frame={frame} title={title} onClose={close} pending={facade.request.isPending} items={items} />
}

function ExecutionReview({ frame, facade, id, name, team, close }: {
  frame: AccountFrame; facade: ReturnType<typeof useExecutionPanel>['facade']
  id: string; name: string; team: string; close: () => void
}) {
  const { t, now, verification, setVerification, expiresAt, twoFactorRequired, revoking, setRevoking,
    error, row, pending, verify, approve, revoke } = useExecutionIssuerReview(facade, id)
  const { i18n, t: common } = useTranslation('common')
  const approval = useApprovalFields()
  const { state } = useAdminList()
  const loading = state(facade.review, t('executionIssuer.unavailable'))
  const items: AdminItem[] = loading ?? []
  if (row && !loading) {
    const status = executionReviewStatus(row, now)
    const line = (key: string, detail: string) => items.push({ id: key, kind: 'row', label: t(key), detail })
    items.push({ id: 'explain', kind: 'notice', label: t(revoking ? 'executionIssuer.revokeExplanation' : 'executionIssuer.explanation') })
    line('retainedImport.computer', name)
    line('retainedImport.team', team)
    line('retainedImport.expires', new Date(row.expiresAt).toLocaleString(i18n.language))
    line('sessions.status', t(`executionIssuer.status.${status}`))
    if (!revoking && status === 'pending-local') items.push({ id: 'local', kind: 'notice',
      label: t('executionIssuer.localStep', { computer: name }) })
    line('retainedImport.fingerprint', row.keyId)
    line('retainedImport.enrollmentId', row.enrollmentId)
    line('executionIssuer.origin', row.descriptor.pairedOrigin)
    line('executionIssuer.release', row.descriptor.custody.releaseDigest)
    line('executionIssuer.service', row.descriptor.custody.serviceImageDigest)
    items.push({ id: 'refresh', kind: 'button', label: t('retainedImport.refresh'), disabled: pending,
      run: () => { setVerification(null); void facade.review.refetch() } })
    if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: error })
    if (!revoking && status === 'pending-human') approval(items, verification, twoFactorRequired, expiresAt <= now,
      pending, t('executionIssuer.approve'), verify, approve)
    if (status !== 'revoked') items.push({ id: 'revoke', kind: 'button', danger: true, disabled: pending,
      label: t(revoking ? 'executionIssuer.confirmRevoke' : 'executionIssuer.revoke'), run: revoke })
    if (revoking) items.push({ id: 'cancel', kind: 'button', label: common('cancel'),
      disabled: pending, run: () => setRevoking(false) })
  }
  return <Review frame={frame} title={t(revoking ? 'executionIssuer.revokeTitle' : 'executionIssuer.title')}
    items={items} onClose={close} pending={pending} />
}

export function Retained({ frame, executorId, close }: { frame: AccountFrame; executorId: string; close: () => void }) {
  const panel = useRetainedPanel(executorId)
  const { t, computer, facade, request, select, busy, error, invalidReview, enrollmentId, grantId } = panel
  const { state } = useAdminList()
  const loading = state(computer, t(retainedImportErrorKey(computer.error)))
  const items: AdminItem[] = loading ?? []
  if (!loading && computer.data) {
    if (enrollmentId) return <Issuer key={enrollmentId} frame={frame} panel={panel} id={enrollmentId} />
    if (grantId) return <Grant key={grantId} frame={frame} panel={panel} />
    items.push({ id: 'machine', kind: 'row', label: computer.data.label })
    const { issuers, grants } = facade
    const waiting = state(issuers, t(retainedImportErrorKey(issuers.error)), 'issuers-')
    if (waiting) items.push(...waiting)
    else if (issuers.data) {
      for (const row of issuers.data.offers) items.push({ id: row.offerId, kind: 'row',
        label: t('retainedImport.prepare'), detail: row.environmentId, run: busy ? undefined : () => request(row.offerId) })
      if (!issuers.data.offers.length) items.push({ id: 'empty', kind: 'notice', label: t('retainedImport.empty') })
      for (const row of issuers.data.enrollments) items.push({ id: row.enrollmentId, kind: 'row',
        label: t(`retainedImport.status.${row.status}`), detail: row.challenge.environmentId,
        run: () => select('issuer', row.enrollmentId) })
      if (!issuers.data.enrollments.length) items.push({ id: 'none', kind: 'notice', label: t('retainedImport.noPermissions') })
    }
    const importing = state(grants, t(retainedImportErrorKey(grants.error)), 'grants-')
    if (importing) items.push(...importing)
    else for (const row of grants.data ?? []) items.push({ id: row.grantId, kind: 'row',
      label: t(`retainedImport.importStatus.${row.status}`), detail: row.challenge.environmentId,
      run: () => select('grant', row.grantId) })
    if (error || invalidReview) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
      label: error ?? t('retainedImport.invalidReview') })
  }
  return <Review frame={frame} title={t('retainedImport.title')} items={items} pending={busy} onClose={close} />
}
