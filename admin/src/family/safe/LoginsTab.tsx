import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faKey } from '@fortawesome/free-solid-svg-icons'
import { SECRET_REVEAL_HIDE_AFTER_SECONDS } from '@nessie/schemas'

import { SecretValueReveal } from '../../components/features/secrets/SecretValueReveal'
import type { SecretRevealCopy } from '../../components/features/secrets/secret-reveal-copy'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { QueryState } from '../../components/shared/QueryState'
import { useRevokeSecret } from '../../facades/secrets/hooks'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { LoginDialog } from './LoginDialog'
import { loginHref, type SafeLogin } from './safe-model'
import { useSafeLogins } from './useFamilySafe'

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

export const LoginsTab = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('family-safe')
  const { isError, isPending, logins, refetch } = useSafeLogins(projectId)
  const revoke = useRevokeSecret()
  const [editing, setEditing] = useState<SafeLogin | 'new' | null>(null)
  const [removing, setRemoving] = useState<SafeLogin | null>(null)

  return (
    <QueryState
      errorLabel={t('logins.error')}
      loadingLabel={t('logins.loading')}
      query={{ isError, isLoading: isPending, refetch }}
    >
      {() => (
        <div className="fsafe-tab">
          <div className="fsafe-tab-actions">
            <FamilyButton onClick={() => setEditing('new')}>{t('logins.add')}</FamilyButton>
          </div>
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
                        {login.userName ? <div><dt>{t('login.userName')}</dt><dd>{login.userName}</dd></div> : null}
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
          <ConfirmMutationDialog
            body={<p>{t('logins.removeBody')}</p>}
            cancelLabel={t('logins.keep')}
            confirmLabel={t('logins.remove')}
            errorFallback={t('logins.removeFailed', { login: removing?.for ?? '' })}
            mutation={revoke}
            onClose={() => setRemoving(null)}
            open={removing !== null}
            stackActionsOnPhone
            title={t('logins.removeTitle', { login: removing?.for ?? '' })}
            variables={removing ? removing.reference : null}
          />
        </div>
      )}
    </QueryState>
  )
}
