import { userDisplayLabel } from '../../../lib/user-display-label'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import { LoaderCircle, Plus } from 'lucide-react'
import type { MeUser, SignedInAccount } from '@nessie/schemas'

import { UserAvatar } from '../../../components/shared/UserAvatar'
import { useSignedInAccounts } from '../../../facades/auth/accounts'
import { useAuthProviders } from '../../../facades/auth/hooks'
import { useTeamSwitchNavigation } from '../../../providers/useTeamSwitchNavigation'
import { startAddAccount } from '../../../lib/external-auth'
import { ADD_ACCOUNT_LOGIN_PATH, canAddSignedInAccount, otherSignedInAccounts } from '../../../lib/signed-in-accounts'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useFocusMode } from '../../../providers/FocusModeProvider'
import { useTheme } from '../../../providers/ThemeProvider'
import { useToasts } from '../../../providers/ToastProvider'

/** The sign-in screen, in the mode that adds an account beside the current one. */
export { ADD_ACCOUNT_LOGIN_PATH } from '../../../lib/signed-in-accounts'

type AccountsSectionProps = {
  onClose: () => void
  open: boolean
  token: string | null
  user: MeUser
}

/**
 * The top of the avatar menu: the account the session is, the "+" that signs
 * another one in beside it, and every other account signed in on this device,
 * each one tap from being current (docs/deployment-modes-and-auth-spec/
 * multiple-accounts.md).
 *
 * With one SSO provider "+" opens it directly, asking it for its account
 * chooser so the browser's current Google account is not silently reused;
 * anything else — several providers, a local install's password — goes to the
 * sign-in screen in its add-account mode, which offers them all.
 */
export const AccountsSection = ({ onClose, open, token, user }: AccountsSectionProps) => {
  const { t } = useTranslation('accountMenu')
  const { me, switchAccount } = useAuthSession()
  const { focusModeEnabled } = useFocusMode()
  // The menu stays mounted while closed; "+" is pressed only once it is open.
  const { data: providers = [] } = useAuthProviders({ enabled: open })
  const { signInTheme } = useTheme()
  const { pushToast } = useToasts()
  const navigate = useOpenRoute()
  const landInTeam = useTeamSwitchNavigation()
  const accounts = useSignedInAccounts({ enabled: open })
  const [busyUserId, setBusyUserId] = useState<string | null>(null)
  const others = otherSignedInAccounts(accounts.data, me)
  const canAdd = canAddSignedInAccount(accounts.data, me)

  const addAccount = (): void => {
    onClose()
    const ssoProviders = providers.filter(
      (provider) => provider.enabled && provider.type !== 'local-bootstrap',
    )
    const hasPasswordSignIn = providers.some((provider) => provider.type === 'local-bootstrap')
    const [onlyProvider] = ssoProviders
    if (ssoProviders.length !== 1 || hasPasswordSignIn || !onlyProvider) {
      void navigate(ADD_ACCOUNT_LOGIN_PATH)
      return
    }
    void startAddAccount({ providerId: onlyProvider.providerId, theme: signInTheme }).catch(() => {
      pushToast({ body: t('accounts.addFailedBody'), title: t('accounts.addFailedTitle') })
    })
  }

  const switchTo = async (account: SignedInAccount): Promise<void> => {
    setBusyUserId(account.user.id)
    try {
      await switchAccount(account.slot)
      onClose()
      // The account opens on its own current team; a tenant address follows.
      const landing = account.uoaTeams?.find((team) => team.active)
      if (landing) await landInTeam(landing.teamId)
      else void navigate('/channels', { replace: true })
    } catch {
      pushToast({
        body: t('accounts.switchFailedBody', { email: account.user.email }),
        title: t('accounts.switchFailedTitle'),
      })
      void accounts.refetch()
    } finally {
      setBusyUserId(null)
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <UserAvatar
          avatarAttachmentId={user.avatarAttachmentId}
          avatarUrl={user.avatarUrl}
          displayName={userDisplayLabel(user.displayName)}
          focusPresence={focusModeEnabled}
          ringColor="var(--panel)"
          showPresence
          showStatus
          size={32}
          token={token}
          userId={user.id}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-[color:var(--tx)]">
            {userDisplayLabel(user.displayName)}
          </div>
          <div className="truncate text-[11px] text-[color:var(--tx3)]">{user.email}</div>
        </div>
        <button
          aria-label={t('accounts.add')}
          className="admin-account-menu-row-action"
          disabled={!canAdd || busyUserId !== null}
          onClick={addAccount}
          title={canAdd ? t('accounts.add') : t('accounts.addLimit')}
          type="button"
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5 text-[color:var(--tx2)]" strokeWidth={2} />
        </button>
      </div>

      {others.map((account) => {
        const busy = busyUserId === account.user.id
        return (
          <button
            aria-busy={busy}
            aria-label={t('accounts.switchTo', { email: account.user.email })}
            className="admin-account-menu-row"
            disabled={busyUserId !== null}
            key={account.user.id}
            onClick={() => void switchTo(account)}
            type="button"
          >
            {/* This session's bearer reaches another account's UnlikeOtherAI
                picture only where the two share an organisation; elsewhere
                the relay refuses and the profile picture or initials stand. */}
            <UserAvatar
              avatarUrl={account.user.avatarUrl}
              displayName={userDisplayLabel(account.user.displayName)}
              size={24}
              token={token}
              userId={account.user.id}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{userDisplayLabel(account.user.displayName)}</span>
              <span className="block truncate text-[11px] text-[color:var(--tx3)]">
                {account.user.email}
              </span>
            </span>
            {busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : null}
          </button>
        )
      })}
    </div>
  )
}
