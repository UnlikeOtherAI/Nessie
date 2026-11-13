import { Skeleton } from '../../components/primitives/Skeleton'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsMetaConnectSession } from '@nessie/schemas'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCommsMetaConnectSession } from '../../facades/comms/meta'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useRedirect } from '../../navigation/redirect'
import { ConnectMetaForm } from './ConnectMetaForm'
import { useMetaConnectFlow } from '../../components/features/comms/useMetaConnectFlow'

const CHANNELS_PATH = '/comms/accounts'

/** Which sentence an attempt that did not reach the form ends on. */
type Outcome = 'denied' | 'no_pages' | 'provider_error' | 'expired' | 'not_found'

const failureOutcome = (session: CommsMetaConnectSession): Outcome => {
  if (session.status === 'expired') return 'expired'
  if (session.failureCode === 'denied' || session.failureCode === 'no_pages') return session.failureCode
  return 'provider_error'
}

/** Try again after a failure; Start again after the attempt ran out or was never ours. */
const OUTCOME_ACTION: Record<Outcome, 'tryAgain' | 'startAgain'> = {
  denied: 'tryAgain',
  expired: 'startAgain',
  no_pages: 'tryAgain',
  not_found: 'startAgain',
  provider_error: 'tryAgain',
}

const Ending = ({ onCancel, outcome }: { onCancel: () => void; outcome: Outcome }) => {
  const { t } = useTranslation('comms')
  const { t: tCommon } = useTranslation('common')
  const connect = useMetaConnectFlow()
  const action = OUTCOME_ACTION[outcome]
  return (
    <div className="space-y-4" data-outcome={outcome}>
      <p className="text-sm text-[color:var(--tx)]" role="status">{t(`connect.outcome.${outcome}`)}</p>
      <div className="flex flex-wrap gap-2">
        <button
          className="admin-button admin-button-primary"
          disabled={connect.busy}
          onClick={() => void connect.begin()}
          type="button"
        >
          {connect.busy ? t('accounts.add.metaOpening') : t(`connect.${action}`)}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">
          {tCommon('cancel')}
        </button>
      </div>
      {connect.error ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {t(connect.error === 'not_configured' ? 'accounts.add.metaNotConfigured' : 'accounts.add.metaFailed')}
        </p>
      ) : null}
    </div>
  )
}

/** A finished attempt opens the channel it made; one reopened later opens the list. */
const Completed = ({ session }: { session: CommsMetaConnectSession }) => {
  const { t } = useTranslation('comms')
  const redirect = useRedirect()
  const first = session.pages
    .flatMap((page) => [page.facebook.endpointId, page.instagram?.endpointId ?? null])
    .find((id): id is string => Boolean(id))
  useEffect(() => {
    redirect(first ? `${CHANNELS_PATH}/${encodeURIComponent(first)}` : CHANNELS_PATH)
  }, [first, redirect])
  return <p className="text-sm text-[color:var(--tx3)]" role="status">{t('connect.opening')}</p>
}

/**
 * Clients › Channels › Connect Facebook & Instagram. The attempt's id stays in
 * the address, so a reload, or the native shell returning to the foreground
 * after Facebook, lands on the same attempt; only the person who started it
 * can read it.
 */
export const CommsConnectMetaPage = () => {
  const { t } = useTranslation('comms')
  const { t: tCommon } = useTranslation('common')
  const [params] = useSearchParams()
  const sessionId = params.get('session')
  const session = useCommsMetaConnectSession(sessionId)
  const navigation = usePhoneNavigation()
  const navigate = useOpenRoute()
  const cancel = () => {
    if (navigation) navigation.back({ fallback: CHANNELS_PATH })
    else void navigate(CHANNELS_PATH)
  }
  const missing = session.error instanceof ApiClientError && session.error.status === 404

  const body = () => {
    if (!sessionId) return <Ending onCancel={cancel} outcome="expired" />
    if (session.isLoading) {
      return <Skeleton label={t('connect.loading')} variant="list" />
    }
    if (missing) return <Ending onCancel={cancel} outcome="not_found" />
    if (session.isError || !session.data) {
      return (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {t('connect.loadError')}{' '}
          <button className="underline" onClick={() => void session.refetch()} type="button">{tCommon('retry')}</button>
        </p>
      )
    }
    const current = session.data
    switch (current.status) {
      case 'pending':
        return (
          <div className="space-y-4">
            <p className="text-sm text-[color:var(--tx)]" role="status">{t('connect.pending')}</p>
            <button className="admin-button admin-button-secondary" onClick={cancel} type="button">
              {tCommon('cancel')}
            </button>
          </div>
        )
      case 'authorized':
        return <ConnectMetaForm onCancel={cancel} session={current} />
      case 'completed':
        return <Completed session={current} />
      default:
        return <Ending onCancel={cancel} outcome={failureOutcome(current)} />
    }
  }

  // The form owns its scroller and its action bar; every other state is a
  // sentence and its next step.
  const form = session.data?.status === 'authorized' && sessionId && !missing
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader backLabel={t('connect.back')} onBack={cancel} title={t('connect.title')} />
      {form ? body() : (
        <div className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
          {body()}
        </div>
      )}
    </div>
  )
}
