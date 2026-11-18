import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faKey } from '@fortawesome/free-solid-svg-icons'
import { SECRET_REVEAL_HIDE_AFTER_SECONDS } from '@nessie/schemas'

import { SecretValueReveal } from '../../components/features/secrets/SecretValueReveal'
import type { SecretRevealCopy } from '../../components/features/secrets/secret-reveal-copy'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { useRevokeSecret } from '../../facades/secrets/hooks'
import { claimError } from '../../lib/claimed-errors'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { LoginDialog } from './LoginDialog'
import { loginHref, type SafeLogin } from './safe-model'
import { useSafeLogins } from './useFamilySafe'

/** The shared Show and Copy, in the Safe's words. */
const revealCopy = (t: TFunction, login: string): SecretRevealCopy => ({
  copied: t('reveal.copied'), copy: t('reveal.copy'), copyFailed: t('reveal.copyFailed'),
  copyLabel: t('reveal.copyLabel', { login }), denied: t('reveal.denied'), failed: t('reveal.failed'),
  hiddenValue: t('logins.hidden'), hide: t('reveal.hide'), hideLabel: t('reveal.hideLabel', { login }),
  hidesItself: t('reveal.hidesItself', { seconds: SECRET_REVEAL_HIDE_AFTER_SECONDS }),
  rateLimited: t('reveal.rateLimited'), show: t('reveal.show'), showLabel: t('reveal.showLabel', { login }),
  verify: {
    cancel: t('reveal.verify.cancel'), confirm: t('reveal.verify.confirm'), failed: t('reveal.verify.failed'),
    intro: t('reveal.verify.intro'), password: t('reveal.verify.password'), title: t('reveal.verify.title'),
    unavailable: t('reveal.verify.unavailable'), wrongCode: t('reveal.verify.wrongCode'),
    wrongPassword: t('reveal.verify.wrongPassword'),
    code: {
      authenticator: t('reveal.verify.authenticator'), code: t('reveal.verify.code'),
      describe: t('reveal.verify.codeDescribe'), resend: t('reveal.verify.resend'), sent: t('reveal.verify.codeSent'),
    },
  },
})

/**
 * Logins: one row per secret of the parents' project. A row shows what the
 * login is for, the user name, the web address and the note; the password
 * stays hidden until the person presses Show (or Copy) and signs in again, and
 * hides itself again. Whoever can open the Safe may add, edit and remove its
 * logins: the parents, and every grown-up a parent let in, since the members
 * of a protected project manage its secrets.
 */
export const LoginsTab = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('family-safe')
  const { isError, isPending, logins, refetch } = useSafeLogins(projectId)
  const revoke = useRevokeSecret()
  const [editing, setEditing] = useState<SafeLogin | 'new' | null>(null)
  const [removing, setRemoving] = useState<SafeLogin | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (isPending) return <p className="fsafe-status" role="status">{t('logins.loading')}</p>
  if (isError) {
    return (
      <div className="fsafe-status">
        <p role="alert">{t('logins.error')}</p>
        <FamilyButton onClick={() => void refetch()} tone="quiet">{t('retry')}</FamilyButton>
      </div>
    )
  }

  return (
    <div className="fsafe-tab">
      <div className="fsafe-tab-actions">
        <FamilyButton onClick={() => setEditing('new')}>{t('logins.add')}</FamilyButton>
      </div>
      {error ? <p className="fsafe-error" role="alert">{error}</p> : null}
      {logins.length === 0 ? (
        <FamilyEmptyState body={t('logins.emptyParent')} helper="clip" />
      ) : (
        <ul aria-label={t('logins.label')} className="fsafe-rows">
          {logins.map((login) => {
            const href = login.webAddress ? loginHref(login.webAddress) : null
            return (
              <li className="fsafe-row" data-login-reference={login.reference} key={login.reference}>
                <span aria-hidden="true" className="fsafe-row-icon"><FontAwesomeIcon icon={faKey} /></span>
                <div className="fsafe-row-main">
                  <span className="fsafe-row-title">{login.for}</span>
                  <dl className="fsafe-login-facts">
                    {login.userName ? (
                      <div><dt>{t('login.userName')}</dt><dd>{login.userName}</dd></div>
                    ) : null}
                    {login.webAddress ? (
                      <div>
                        <dt>{t('login.url')}</dt>
                        <dd>{href ? <a href={href} rel="noopener noreferrer" target="_blank">{login.webAddress}</a> : login.webAddress}</dd>
                      </div>
                    ) : null}
                    <div className="fsafe-login-password">
                      <dt>{t('login.password')}</dt>
                      <dd>
                        {login.viewerMayManage ? (
                          <SecretValueReveal button={FamilyButton} className="fsafe-reveal"
                            copy={revealCopy(t, login.for)} reference={login.reference} />
                        ) : <span aria-label={t('logins.hidden')} className="fsafe-hidden" role="img">••••••••</span>}
                      </dd>
                    </div>
                  </dl>
                  {login.note ? <p className="fsafe-row-note">{login.note}</p> : null}
                </div>
                {login.viewerMayManage ? (
                  <div className="fsafe-row-actions">
                    <FamilyButton aria-label={t('logins.editOne', { login: login.for })} onClick={() => setEditing(login)} tone="quiet">
                      {t('logins.edit')}
                    </FamilyButton>
                    <FamilyButton aria-label={t('logins.removeOne', { login: login.for })} onClick={() => setRemoving(login)} tone="quiet">
                      {t('logins.remove')}
                    </FamilyButton>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {editing ? (
        <LoginDialog login={editing === 'new' ? null : editing} onClose={() => setEditing(null)} projectId={projectId} />
      ) : null}
      <ConfirmDialog
        body={<p>{t('logins.removeBody')}</p>}
        cancelLabel={t('logins.keep')}
        confirmLabel={t('logins.remove')}
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return
          revoke.mutate(removing.reference, {
            onError: (failure) => {
              claimError(failure)
              setError(t('logins.removeFailed', { login: removing.for }))
              setRemoving(null)
            },
            onSuccess: () => setRemoving(null),
          })
        }}
        open={removing !== null}
        pending={revoke.isPending}
        stackActionsOnPhone
        title={t('logins.removeTitle', { login: removing?.for ?? '' })}
      />
    </div>
  )
}
