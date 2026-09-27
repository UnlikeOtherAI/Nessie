import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import { Row, RowList } from '../../../components/shared/RowList'
import { sectionTitleClass } from '../settings-presentation'
import {
  useGrantSendAuthorization,
  useRevokeSendGrant,
  useSendGrants,
  type SendGrant,
} from '../../../facades/gmail/hooks'
import { SendBoundaryEditor } from './SendBoundaryEditor'

/**
 * Standing permission for agents to act on your behalf.
 *
 * The home for a consent given in two other places — after the Google grant,
 * and on an approval card's "don't ask again" — so it is where a person comes
 * to see what they agreed to and take it back. Showing the expiry matters: a
 * grant with no visible end is one nobody remembers giving.
 *
 * Two positions beyond "ask me every time": send whenever I ask, and decide
 * within a boundary I wrote. The boundary is the person's own words, judged per
 * action; this screen is where they edit it after seeing how it went.
 */

const formatExpiry = (
  expiresAt: string | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string =>
  expiresAt === null
    ? t('send.untilRevoke')
    : t('send.until', {
      date: new Date(expiresAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language),
    })

/** The running shape of a judged grant: what it did, not how confident it was. */
const decisionShape = (
  grant: SendGrant,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null => {
  if (grant.mode !== 'judged') return null
  if (grant.decidedCount === 0 && grant.askedCount === 0) {
    return t('send.nothingYet')
  }
  return t('send.decidedAndAsked', { sent: grant.decidedCount, asked: grant.askedCount })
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
  const { t } = useTranslation('settingsConnections')
  const update = useGrantSendAuthorization()
  const [editing, setEditing] = useState(false)
  const [boundary, setBoundary] = useState(grant.boundary ?? '')

  const save = () => {
    update.mutate(
      {
        connectionId: grant.connectionId,
        agentId: grant.agentId,
        duration: '30d',
        mode: 'judged',
        boundary,
      },
      { onSuccess: () => setEditing(false) },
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
          {t('send.revoke')}
        </button>
      }
    >
      <p className="mt-1 text-[11px] text-[color:var(--tx3)]">
        {grant.mode === 'judged'
          ? t('send.decidesWithin')
          : t('send.sendsWhenAsked')}
        {' · '}
        {formatExpiry(grant.expiresAt, t)}
        {decisionShape(grant, t) ? ` · ${decisionShape(grant, t)}` : ''}
      </p>
      {grant.mode === 'judged' && !editing ? (
        <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx2)]">
          “{grant.boundary}”{' '}
          <button
            className="font-semibold text-[color:var(--accent)]"
            onClick={() => setEditing(true)}
            type="button"
          >
            {t('send.edit')}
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
              {t('send.save')}
            </button>
            <button
              className="admin-button admin-button-secondary"
              disabled={update.isPending}
              onClick={() => setEditing(false)}
              type="button"
            >
              {t('send.cancel')}
            </button>
          </div>
        </>
      ) : null}
    </Row>
  )
}

export const SendAuthorizationSection = () => {
  const { t } = useTranslation('settingsConnections')
  const grants = useSendGrants()
  const revoke = useRevokeSendGrant()
  const rows = grants.data?.grants ?? []

  // Nothing granted is the normal state; an empty section would be noise.
  if (rows.length === 0) return null

  return (
    <section className="admin-card p-4" data-testid="send-authorizations">
      <h2 className={sectionTitleClass}>{t('send.acting')}</h2>
      <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
        {t('send.description')}
      </p>
      <div className="mt-2">
        <RowList label={t('send.rowLabel')}>
          {rows.map((grant) => (
            <GrantRow
              grant={grant}
              key={grant.id}
              onRevoke={() => revoke.mutate(grant.id)}
              revoking={revoke.isPending}
            />
          ))}
        </RowList>
      </div>
    </section>
  )
}
