import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormError } from '../../../components/shared/FormActions'
import { Row, RowList } from '../../../components/shared/RowList'
import {
  useGrantSendAuthorization,
  useRevokeSendGrant,
  useSendGrants,
  type SendGrant,
} from '../../../facades/gmail/hooks'
import { SendBoundaryEditor } from './SendBoundaryEditor'

/**
 * Standing permission for agents to manage your calendar on request.
 *
 * The home for a consent given in two other places — after the Google grant,
 * and on an approval card's "don't ask again" — so it is where a person comes
 * to see what they agreed to and take it back. Showing the expiry matters: a
 * grant with no visible end is one nobody remembers giving.
 *
 * Email always needs a human Send; retained grants apply to calendar actions.
 * Two positions beyond "ask me every time": act whenever I ask, and decide
 * within a boundary I wrote. The boundary is the person's own words, judged per
 * action; this screen is where they edit it after seeing how it went.
 */

const GrantRow = ({
  grant,
  onRevoke,
  revoking,
}: {
  grant: SendGrant
  onRevoke: () => void
  revoking: boolean
}) => {
  const { t, i18n } = useTranslation('settingsConnections')
  const update = useGrantSendAuthorization()
  const [editing, setEditing] = useState(false)
  const [boundary, setBoundary] = useState(grant.boundary ?? '')
  const [error, setError] = useState<string | null>(null)

  const save = () => {
    update.mutate(
      {
        connectionId: grant.connectionId,
        agentId: grant.agentId,
        duration: '30d',
        mode: 'judged',
        boundary,
      },
      {
        onError: () => setError(t('sendAuthorization.saveError')),
        onSuccess: () => setEditing(false),
      },
    )
  }

  return (
    <Row
      title={
        <span className="text-xs font-semibold text-[color:var(--tx)]">
          {grant.agentName}
          {grant.accountEmail ? (
            <span className="ml-1.5 font-normal text-[color:var(--tx3)]">
              — {grant.accountEmail}
            </span>
          ) : null}
        </span>
      }
      trailing={
        <button
          className="admin-button admin-button-secondary admin-button-danger"
          disabled={revoking}
          onClick={onRevoke}
          type="button"
        >
          {t('sendAuthorization.revoke')}
        </button>
      }
    >
      <p className="mt-1 text-[11px] text-[color:var(--tx3)]">
        {grant.mode === 'judged'
          ? t('sendAuthorization.judged')
          : t('sendAuthorization.onRequest')}
        {' · '}
        {grant.expiresAt === null
          ? t('sendAuthorization.untilRevoked')
          : t('sendAuthorization.untilDate', {
            date: new Date(grant.expiresAt).toLocaleString(i18n.resolvedLanguage),
          })}
        {grant.mode === 'judged' ? (
          grant.decidedCount === 0 && grant.askedCount === 0
            ? ` · ${t('sendAuthorization.noDecisions')}`
            : ` · ${t('sendAuthorization.sentCount', { count: grant.decidedCount })} · ${t('sendAuthorization.askedCount', { count: grant.askedCount })}`
        ) : null}
      </p>
      {grant.mode === 'judged' && !editing ? (
        <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx2)]">
          “{grant.boundary}”{' '}
          <button
            className="font-semibold text-[color:var(--accent)]"
            onClick={() => setEditing(true)}
            type="button"
          >
            {t('sendAuthorization.edit')}
          </button>
        </p>
      ) : null}
      {editing ? (
        <>
          <SendBoundaryEditor
            disabled={update.isPending}
            onChange={setBoundary}
            value={boundary}
          />
          <div className="mt-2 flex gap-2">
            <button
              className="admin-button admin-button-primary"
              disabled={update.isPending || boundary.trim().length === 0}
              onClick={save}
              type="button"
            >
              {t('sendAuthorization.save')}
            </button>
            <button
              className="admin-button admin-button-secondary"
              disabled={update.isPending}
              onClick={() => setEditing(false)}
              type="button"
            >
              {t('sendAuthorization.cancel')}
            </button>
          </div>
        </>
      ) : null}
      <FormError>{error}</FormError>
    </Row>
  )
}

/**
 * One Google account's standing permissions, on that account's page under
 * "Calendar assistance". Empty is said, not hidden: a person checking what
 * they agreed to learns just as much from "Nothing yet".
 */
export const SendAuthorizationSection = ({ connectionId }: { connectionId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const grants = useSendGrants()
  const revoke = useRevokeSendGrant()
  const [error, setError] = useState<string | null>(null)
  const rows = (grants.data?.grants ?? []).filter((grant) => grant.connectionId === connectionId)

  return (
    <div className="grid gap-2" data-testid="send-authorizations">
      <p className="text-sm text-[color:var(--tx2)]">
        {t('sendAuthorization.description')}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('sendAuthorization.empty')}</p>
      ) : (
        <RowList label={t('sendAuthorization.listLabel')}>
          {rows.map((grant) => (
            <GrantRow
              grant={grant}
              key={grant.id}
              onRevoke={() => {
                setError(null)
                revoke.mutate(grant.id, {
                  onError: () => setError(t('sendAuthorization.revokeError')),
                })
              }}
              revoking={revoke.isPending}
            />
          ))}
        </RowList>
      )}
      <FormError>{error}</FormError>
    </div>
  )
}
