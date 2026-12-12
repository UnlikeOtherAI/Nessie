import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HubSpotSyncSettings } from '@nessie/schemas'

import { FormError, FormActions } from '../../shared/FormActions'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { Card } from '../../shared/Card'
import { Section } from '../../shared/PageBody'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import { syncErrorCode, useHubSpotSyncCommand } from '../../../facades/hubspot-sync/hooks'

export type SyncTeam = HubSpotSyncSettings['teams'][number]
export const SyncConnection = ({ team, viewer }: { team: SyncTeam; viewer: string }) => {
  const { t } = useTranslation('hubspotSync')
  const command = useHubSpotSyncCommand(viewer, team.id)
  const [token, setToken] = useState('')
  const [keyType, setKeyType] = useState<'token' | 'personal_access_key'>('token')
  const [confirmed, setConfirmed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const connected = team.connection?.connected === true
  const perform = async (reuse: boolean) => {
    setError(null)
    try {
      await command.mutateAsync({
        kind: 'connect',
        body: reuse
          ? { source: 'clients_connection' }
          : keyType === 'personal_access_key'
            ? { source: 'personal_access_key', personalAccessKey: token, dedicatedScopeConfirmed: true }
            : { source: 'token', accessToken: token, dedicatedScopeConfirmed: true },
      })
      setToken('')
      setConfirmed(false)
      setEditing(false)
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  const disconnect = async () => {
    setError(null)
    try {
      await command.mutateAsync({ kind: 'disconnect' })
      setEditing(false)
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  return (
    <Section
      title={t('connection.title')}
      description={
        connected
          ? t('connection.portal', { portal: team.connection?.portalId })
          : t('connection.description')
      }
    >
      <Card className="grid min-w-0 gap-4">
        {!team.canConfigure ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('connection.readOnly')}</p>
        ) : null}
        {team.canConfigure && connected && !editing ? (
          <div className="flex flex-wrap gap-2">
            <button
              className="admin-button admin-button-secondary"
              onClick={() => setEditing(true)}
              type="button"
            >
              {t('connection.replace')}
            </button>
            <button
              className="admin-button admin-button-secondary"
              disabled={command.isPending}
              onClick={() => void disconnect()}
              type="button"
            >
              {t('connection.disconnect')}
            </button>
          </div>
        ) : null}
        {team.canConfigure && (!connected || editing) ? (
          <form
            className="grid min-w-0 gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void perform(false)
            }}
          >
            {team.canReuseConnection ? (
              <div>
                <button
                  className="admin-button admin-button-secondary"
                  disabled={command.isPending}
                  onClick={() => void perform(true)}
                  type="button"
                >
                  {t('connection.reuse')}
                </button>
              </div>
            ) : null}
            <FormField label={t('connection.keyType')}>
              <Select
                disabled={command.isPending}
                onChange={(event) => {
                  setKeyType(event.target.value as typeof keyType)
                  setToken('')
                  setError(null)
                }}
                value={keyType}
              >
                <option value="token">{t('connection.bearerKey')}</option>
                <option value="personal_access_key">{t('connection.personalKey')}</option>
              </Select>
            </FormField>
            <FormField
              label={t(keyType === 'personal_access_key' ? 'connection.personalToken' : 'connection.token')}
              help={t(keyType === 'personal_access_key' ? 'connection.personalKeyHint' : 'connection.tokenHint')}
            >
              <Input
                autoComplete="off"
                disabled={command.isPending}
                onChange={(event) => setToken(event.target.value)}
                type="password"
                value={token}
              />
            </FormField>
            <label className="flex items-start gap-2 text-sm text-[color:var(--tx2)]">
              <input
                checked={confirmed}
                disabled={command.isPending}
                onChange={(event) => setConfirmed(event.target.checked)}
                type="checkbox"
              />
              <span>{t('connection.dedicated')}</span>
            </label>
            <FormActions>
              {editing ? (
                <button
                  className="admin-button admin-button-secondary"
                  onClick={() => {
                    setEditing(false)
                    setToken('')
                    setConfirmed(false)
                  }}
                  type="button"
                >
                  {t('cancel')}
                </button>
              ) : null}
              <button
                className="admin-button"
                disabled={command.isPending || token.trim().length < 20 || !confirmed}
                type="submit"
              >
                {t('connection.connect')}
              </button>
            </FormActions>
          </form>
        ) : null}
        {error ? <FormError>{t(syncFailureKey(error))}</FormError> : null}
      </Card>
    </Section>
  )
}
