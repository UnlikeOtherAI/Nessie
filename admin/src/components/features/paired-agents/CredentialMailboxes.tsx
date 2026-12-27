import { useTranslation } from 'react-i18next'
import { useAgentAccessCredentialMailboxes } from '../../../facades/agent-access/hooks'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Card } from '../../shared/Card'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { SectionLabel } from '../../primitives/SectionLabel'
import { mailboxProviderLabel } from './paired-agent-presentation'

/**
 * Which mailboxes one of your own programs may read in the team you are in.
 * Only on your own credential: the organisation's list shows that a program
 * reads mail, never whose addresses. Changing the list is a fresh approval,
 * so the screen says how instead of offering a control that would widen it.
 */
export const CredentialMailboxes = ({ active, credentialId }: { active: boolean; credentialId: string }) => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const team = activeTeam(me)?.label ?? ''
  const mailboxes = useAgentAccessCredentialMailboxes({
    credentialId, enabled: active, teamId: me?.context.teamId ?? null,
  })
  return (
    <Card as="section">
      <SectionLabel>{t('pairedAgents.mail.credentialTitle', { team })}</SectionLabel>
      <div className="mt-3 grid gap-3">
        {active ? (
          <QueryState
            className="py-3"
            emptyLabel={t('pairedAgents.mail.credentialNone', { team })}
            errorLabel={t('pairedAgents.mail.loadFailed')}
            isEmpty={(mailboxes.data?.length ?? 0) === 0}
            loadingLabel={t('pairedAgents.mail.loading')}
            query={mailboxes}
          >
            {() => (
              <RowList label={t('pairedAgents.mail.credentialTitle', { team })}>
                {mailboxes.data?.map((mailbox) => (
                  <Row
                    key={`${mailbox.source}:${mailbox.accountId}`}
                    subtitle={[
                      mailboxProviderLabel(mailbox.source, t),
                      mailbox.address !== mailbox.label ? mailbox.address : null,
                      t(mailbox.scope === 'personal' ? 'pairedAgents.mail.personal' : 'pairedAgents.mail.shared'),
                    ].filter(Boolean).join(' · ')}
                    title={mailbox.label}
                  />
                ))}
              </RowList>
            )}
          </QueryState>
        ) : (
          <p className="text-sm text-[color:var(--tx3)]">{t('pairedAgents.mail.credentialEnded')}</p>
        )}
        {active ? <p className="text-xs text-[color:var(--tx3)]">{t('pairedAgents.mail.credentialChange')}</p> : null}
        <p className="text-xs text-[color:var(--tx3)]">{t('pairedAgents.mail.retention')}</p>
      </div>
    </Card>
  )
}
