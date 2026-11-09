import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TeamArchivedNotice } from '../components/features/settings/TeamArchivedNotice'
import { Notice } from '../components/primitives/Notice'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTenantHost } from '../facades/team/tenant-host'
import { currentTeamPath, sharedBrowserOrigin } from '../lib/team-path'
import { isNativeShell } from '../lib/tenant-navigation'
import { archiveSignInDocumentHref, clearPendingTeamArchive, readArchiveReceipt, readPendingTeamArchive,
  submitTeamArchive } from '../lib/team-archive'

export const TeamArchiveReceiptPage = () => {
  const { t } = useTranslation('settings')
  const session = useAuthSession()
  const open = useOpenRoute()
  const host = useTenantHost()
  const [pending] = useState(readPendingTeamArchive)
  const [state, setState] = useState<'pending' | 'failed' | 'done'>('pending')
  const [retry, setRetry] = useState(0)
  const submitting = useRef(false)
  const live = useRef(session)
  live.current = session
  useEffect(() => {
    if (!pending) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async (allowSubmission: boolean) => {
      try {
        let receipt = await readArchiveReceipt(pending.ticket)
        if (!receipt && !submitting.current) {
          if (!allowSubmission) throw new Error('ARCHIVE_UNCONFIRMED')
          const current = live.current
          if (current.me?.user.id !== pending.userId || current.me.context.teamId !== pending.teamId) {
            if (!current.startupSettled) { timer = setTimeout(() => { void check(allowSubmission) }, 1000); return }
            throw new Error('ORIGINAL_SESSION_REQUIRED')
          }
          const token = current.readCurrentToken()
          if (!token) throw new Error('ORIGINAL_SESSION_REQUIRED')
          submitting.current = true
          try { await submitTeamArchive(pending, token) }
          catch { /* A lost response is reconciled through the UOA receipt. */ }
          finally { submitting.current = false }
          receipt = await readArchiveReceipt(pending.ticket)
          if (!receipt) throw new Error('ARCHIVE_UNCONFIRMED')
        }
        if (disposed) return
        if (receipt?.access_stopped && live.current.readCurrentUserId() === pending.userId
          && live.current.me?.context.teamId === pending.teamId) {
          void live.current.reconcileSession().catch(() => undefined)
        }
        setState(receipt?.status === 'ARCHIVED' && receipt.billing_stopped ? 'done' : 'pending')
        if (receipt?.status !== 'ARCHIVED') timer = setTimeout(() => { void check(false) }, 3000)
      } catch {
        if (!disposed) {
          setState('failed')
          // Recover a lost receipt automatically without repeating a refused mutation.
          timer = setTimeout(() => { void check(false) }, 3000)
        }
      }
    }
    setState('pending')
    void check(true)
    return () => { disposed = true; if (timer) clearTimeout(timer) }
  }, [pending, retry])
  const continueToSignIn = (complete: boolean) => {
    if (complete) clearPendingTeamArchive()
    const href = archiveSignInDocumentHref({ canonicalOrigin: host.data?.signInOrigin ?? sharedBrowserOrigin(),
      currentOrigin: window.location.origin, teamPrefix: currentTeamPath(), native: isNativeShell() })
    if (href) window.location.assign(href)
    else void open('/login', { replace: complete })
  }
  if (pending && state === 'done') return <TeamArchivedNotice teamName={pending.teamName} onContinue={() => continueToSignIn(true)} />
  return <main className="flex min-h-dvh items-center justify-center bg-[color:var(--main)] p-6">
    <div className="w-full max-w-lg space-y-6">
      <h1 className="text-2xl font-semibold text-[color:var(--tx)]">
        {t(pending && state !== 'failed' ? 'danger.pendingTitle' : 'danger.failedTitle', { team: pending?.teamName })}
      </h1>
      {pending ? <>
        <Notice tone={state === 'failed' ? 'danger' : 'info'} role={state === 'failed' ? 'alert' : 'status'}>
          {state === 'failed' ? t('danger.failed', { team: pending.teamName }) : t('danger.pendingBody')}
        </Notice>
        <p className="text-sm text-[color:var(--tx2)]">{t('danger.retention')}</p>
        {state === 'failed' ? <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <button className="admin-button admin-button-primary" type="button"
            onClick={() => setRetry(value => value + 1)}>{t('danger.retry')}</button>
          <button className="admin-button" type="button" onClick={() => continueToSignIn(false)}>
            {t('danger.leaveUnconfirmed')}
          </button>
        </div> : null}
      </> : <>
        <Notice tone="danger">{t('danger.unavailable')}</Notice>
        <button className="admin-button admin-button-primary" type="button" onClick={() => continueToSignIn(true)}>{t('danger.continue')}</button>
      </>}
    </div>
  </main>
}
