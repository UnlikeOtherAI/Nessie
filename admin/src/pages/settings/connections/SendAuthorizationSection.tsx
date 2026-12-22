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
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'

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

/** A note left empty is held, with the editor's own rule shown, rather than sent. */
class BoundaryHeld extends Error {}
/**
 * A changed note re-grants for 30 days, so it saves when the person leaves the
 * box (or picks a starter), never on a pause mid-sentence; a note typed and
 * left on the screen is still sent when the row goes away.
 */
export const NOTE_REST_MS = 10 * 60_000

export function useSendBoundary(grant: SendGrant) {
  const update = useGrantSendAuthorization()
  const [boundary, setBoundary] = useState(grant.boundary ?? '')
  const autosave = useAutosave<{ boundary: string }>(async ({ boundary: note }) => {
    if (!note.trim()) throw new BoundaryHeld()
    if (note === (grant.boundary ?? '')) return
    await update.mutateAsync({
      connectionId: grant.connectionId,
      agentId: grant.agentId,
      duration: '30d',
      mode: 'judged',
      boundary: note,
    })
  }, (_patch, error) => {
    if (!(error instanceof BoundaryHeld)) setBoundary(grant.boundary ?? '')
  })

  return { boundary, setBoundary, autosave }
}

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
  const { boundary, setBoundary, autosave } = useSendBoundary(grant)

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
      {grant.mode === 'judged' ? (
        <>
          <SendBoundaryEditor
            onChange={(note) => {
              setBoundary(note)
              autosave.saveAfterRest({ boundary: note }, NOTE_REST_MS)
            }}
            onCommit={autosave.flush}
            value={boundary}
          />
          <SaveStatus error={t('sendAuthorization.saveError')} onRetry={autosave.retry}
            state={autosave.error instanceof BoundaryHeld ? 'idle' : autosave.state} />
        </>
      ) : null}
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
