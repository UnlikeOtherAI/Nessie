import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import type { SignedInAccount } from '@nessie/schemas'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { useSignedInAccounts } from '../../facades/auth/accounts'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * "Signed in on this device" on the sign-in screen: when the current account's
 * session has ended but others signed in here have not, continuing as one of
 * them is a tap, not another trip through SSO. Accounts somebody signed out of
 * on this device never appear (lib/account-slots.ts), and neither does a
 * sign-in the API just refused (`hiddenSlot`): continuing as it would only
 * bring the person back here.
 */
export const SignedInAccountsChooser = ({ enabled, hiddenSlot }: {
  enabled: boolean
  /** The refused sign-in's slot (`null` is the original cookie); omitted hides none. */
  hiddenSlot?: string | null
}) => {
  const { t } = useTranslation('auth')
  const { t: common } = useTranslation('common')
  const { switchAccount } = useAuthSession()
  const navigate = useOpenRoute()
  const accounts = useSignedInAccounts({ enabled })
  const [busyUserId, setBusyUserId] = useState<string | null>(null)
  const [failedEmail, setFailedEmail] = useState<string | null>(null)
  const listed = enabled
    ? (accounts.data ?? []).filter((account) => hiddenSlot === undefined || account.slot !== hiddenSlot)
    : []
  if (listed.length === 0) return null

  const continueAs = async (account: SignedInAccount): Promise<void> => {
    setFailedEmail(null)
    setBusyUserId(account.user.id)
    try {
      await switchAccount(account.slot)
      void navigate('/channels', { replace: true })
    } catch {
      setFailedEmail(account.user.email ?? t('accounts.emailUnavailable'))
      void accounts.refetch()
    } finally {
      setBusyUserId(null)
    }
  }

  return (
    <div className="signin-section">
      <p className="signin-section-title">{t('accounts.onThisDevice')}</p>
      <ul className="grid gap-2">
        {listed.map((account) => (
          <li key={account.user.id}>
            <button
              aria-busy={busyUserId === account.user.id}
              aria-label={t('accounts.continueAs', { email: account.user.email ?? t('accounts.emailUnavailable') })}
              className={[
                'flex w-full items-center gap-3 rounded-xl border border-[color:var(--sep)]',
                'px-3 py-2.5 text-left transition-colors',
                'hover:bg-[color:var(--overlay-weak)] disabled:opacity-60',
              ].join(' ')}
              disabled={busyUserId !== null}
              onClick={() => void continueAs(account)}
              type="button"
            >
              {/* No session here to read the relay with: the profile picture
                  or initials. */}
              <UserAvatar
                avatarUrl={account.user.avatarUrl}
                displayName={account.user.displayName ?? common('unknownUser')}
                size={32}
                token={null}
                userId={account.user.id}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[color:var(--tx)]">
                  {account.user.displayName ?? common('unknownUser')}
                </span>
                <span className="block truncate text-xs text-[color:var(--tx3)]">
                  {account.user.email ?? t('accounts.emailUnavailable')}
                </span>
              </span>
              <span className="text-xs font-semibold text-[color:var(--accent)]">
                {busyUserId === account.user.id ? t('login.signingIn') : t('accounts.continue')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {failedEmail ? (
        <p className="signin-alert" role="alert">
          {t('accounts.continueFailed', { email: failedEmail })}
        </p>
      ) : null}
    </div>
  )
}
