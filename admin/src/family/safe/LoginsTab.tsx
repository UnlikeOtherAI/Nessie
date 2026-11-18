import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faKey } from '@fortawesome/free-solid-svg-icons'

import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { useRevokeSecret } from '../../facades/secrets/hooks'
import { claimError } from '../../lib/claimed-errors'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { LoginDialog } from './LoginDialog'
import { loginHref } from './login-record'
import { useSafeLogins, type SafeLogin } from './useFamilySafe'

/**
 * Logins: one row per secret of the parents' project. A row shows what the
 * login is for, the user name, the web address and the note; the password is
 * always hidden. Nessie has no route that returns a secret's value to a person
 * (docs/secret-management-spec.md → "reveal … not implemented"), so there is
 * no Show or Copy here until one exists. A parent adds, changes the password
 * of and removes a login; anyone else who opens the Safe reads the rows,
 * because only an owner or admin may write a project's secrets.
 */
export const LoginsTab = ({ canManage, projectId }: { canManage: boolean; projectId: string }) => {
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
      {canManage ? (
        <div className="fsafe-tab-actions">
          <FamilyButton onClick={() => setEditing('new')}>{t('logins.add')}</FamilyButton>
        </div>
      ) : null}
      {error ? <p className="fsafe-error" role="alert">{error}</p> : null}
      {logins.length === 0 ? (
        <FamilyEmptyState body={t(canManage ? 'logins.emptyParent' : 'logins.empty')} helper="clip" />
      ) : (
        <ul aria-label={t('logins.label')} className="fsafe-rows">
          {logins.map((login) => {
            const href = login.url ? loginHref(login.url) : null
            return (
              <li className="fsafe-row" key={login.reference}>
                <span aria-hidden="true" className="fsafe-row-icon"><FontAwesomeIcon icon={faKey} /></span>
                <div className="fsafe-row-main">
                  <span className="fsafe-row-title">{login.for}</span>
                  <dl className="fsafe-login-facts">
                    {login.userName ? (
                      <div><dt>{t('login.userName')}</dt><dd>{login.userName}</dd></div>
                    ) : null}
                    <div>
                      <dt>{t('login.password')}</dt>
                      <dd><span aria-label={t('logins.hidden')} className="fsafe-hidden" role="img">••••••••</span></dd>
                    </div>
                    {login.url ? (
                      <div>
                        <dt>{t('login.url')}</dt>
                        <dd>{href ? <a href={href} rel="noopener noreferrer" target="_blank">{login.url}</a> : login.url}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {login.note ? <p className="fsafe-row-note">{login.note}</p> : null}
                </div>
                {canManage ? (
                  <div className="fsafe-row-actions">
                    <FamilyButton onClick={() => setEditing(login)} tone="quiet">{t('logins.change')}</FamilyButton>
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
