import { useState } from 'react'
import { useExpandProgramTeams } from '../../../facades/agent-access/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { activeTeam } from '../../../lib/teams'
import { AuthorizeProgramTeams } from './AuthorizeProgramTeams'
import { countOtherProgramTeams } from './authorization-team-steps'
import { FormError } from '../../shared/FormActions'
import { Card } from '../../shared/Card'
import { KeyValueList } from '../../shared/KeyValueList'
import { SectionLabel } from '../../primitives/SectionLabel'
import { useTranslation } from 'react-i18next'
import { MailboxChoices, useMailboxSelection } from './MailboxChoices'
import { ProgramT3LaunchGrants } from './ProgramT3LaunchGrants'
import { CredentialMailboxes } from './CredentialMailboxes'
import type { PairedAgentRow } from './PairedAgentsTable'
import {
  SCOPE_ORDER,
  credentialLifecycle,
  formatCredentialDate,
  formatLastUsed,
  hasMailScope,
} from './paired-agent-presentation'

type PairedAgentDetailProps = {
  credential: PairedAgentRow
  /** Your own credential: name the mailboxes it reads. The organisation's view never does. */
  ownCredential?: boolean
}

/**
 * What one paired agent can actually reach.
 *
 * The row can only afford a phrase — "Read and change boards, draft documents"
 * — and a phrase is not enough to revoke on. Here every permission is named
 * with the sentence that says what it means, granted or not, so the question a
 * person came with ("can this thing edit my documents?") is answered without
 * them having to decode a summary.
 */
export const PairedAgentDetail = ({ credential, ownCredential = false }: PairedAgentDetailProps) => {
  const { i18n, t } = useTranslation('settings')
  const { me } = useAuthSession()
  const expand = useExpandProgramTeams()
  const [all, setAll] = useState(false)
  const currentId = me?.context.teamId
  const selectionKey = credential.id + ':' + currentId
  const { mailboxes, setMailboxes, decisionError } = useMailboxSelection(selectionKey)
  const [actionError, setActionError] = useState<string | null>(null)
  const currentName = activeTeam(me)?.label ?? currentId ?? ''
  const home = currentId === credential.homeTeamId
  const homeTeamName = credential.teams?.find(team => team.id === credential.homeTeamId)?.name
  const connected = credential.teams?.some(team => team.id === currentId)
  const otherTeamCount = countOtherProgramTeams(me, credential.teams?.map(team => team.id) ?? [])
  const lifecycle = credentialLifecycle(credential)

  return (
    <div className="grid max-w-3xl gap-4">
      <Card as="section">
        <SectionLabel>{t('pairedAgents.permissions')}</SectionLabel>
        <div className="mt-3 grid gap-3">
          {SCOPE_ORDER.map((scope) => {
            const held = credential.scopes.includes(scope)
            return (
              <div className="flex items-start gap-3" key={scope}>
                <span
                  aria-hidden
                  className={[
                    'mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full text-[10px]',
                    held
                      ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
                      : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]',
                  ].join(' ')}
                >
                  {held ? '✓' : '—'}
                </span>
                <div className="min-w-0">
                  <div
                    className={[
                      'text-sm font-medium',
                      held ? 'text-[color:var(--tx)]' : 'text-[color:var(--tx3)]',
                    ].join(' ')}
                  >
                    {t(`pairedAgents.scopes.${scope}.label`)}
                    {held ? '' : ` — ${t('pairedAgents.notGranted')}`}
                  </div>
                  <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
                    {t(`pairedAgents.scopes.${scope}.detail`)}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      {ownCredential && !credential.resourceTeamId && lifecycle === 'active' && currentId ? <Card as="section">
        <SectionLabel>{t('pairedAgents.teamsTitle')}</SectionLabel>
        <fieldset className="min-w-0" disabled={expand.isPending}>
          {credential.allTeams ? <p>{t('pairedAgents.allTeamsWarning')}</p> : <>
            <p>{!home && homeTeamName
              ? t(connected ? 'pairedAgents.manageTeamsConnectedHome' : 'pairedAgents.manageTeamsOtherHome',
                { home: homeTeamName, team: currentName })
              : t('pairedAgents.manageTeams')}</p>
            {home ? <AuthorizeProgramTeams all={all} currentTeam={currentName} otherTeamCount={otherTeamCount}
              selectedSummary={credential.teams?.map(team => team.name).join(', ')}
              showHeading={false} onChange={setAll} /> : null}
          </>}
          {!connected && hasMailScope(credential.scopes) ? <MailboxChoices onSelectedChange={setMailboxes}
            selected={mailboxes} requestKey={selectionKey} /> : null}
        </fieldset>
        {(!credential.allTeams && home && all) || !connected ? <button className="admin-button admin-button-primary"
          disabled={expand.isPending} onClick={() => {
            setActionError(null)
            expand.mutate({
              credentialId: credential.id, teamId: currentId,
              mode: !credential.allTeams && home && all ? 'all' : 'current',
              ...(!connected && mailboxes.length ? { mailboxSelections: mailboxes } : {}),
            }, { onError: error => setActionError(decisionError(error)) })
          }} type="button">{credential.allTeams ? t('pairedAgents.approveTeamSeparately', { team: currentName })
            : all && home ? t('pairedAgents.enableAllTeams') : t('pairedAgents.addTeam', { team: currentName })}</button> : null}
        <FormError>{actionError}</FormError>
      </Card> : null}

      {(ownCredential && credential.scopes.includes('mail_read'))
        || (ownCredential && hasMailScope(credential.scopes)) ? (
        <CredentialMailboxes active={lifecycle === 'active'} credentialId={credential.id} />
      ) : null}

      {ownCredential && (home || connected) && currentId && lifecycle === 'active'
        && credential.scopes.includes('coding_sessions_execute') ? (
          <ProgramT3LaunchGrants key={selectionKey} credentialId={credential.id} teamId={currentId} />
        ) : null}

      <Card as="section">
        <SectionLabel>{t('pairedAgents.credential')}</SectionLabel>
        <div className="mt-3">
          <KeyValueList
            items={[
              ...(credential.user
                ? [{ label: t('pairedAgents.worksAsLabel'), value: credential.user.displayName }]
                : [{ label: t('pairedAgents.worksAsLabel'), value: t('pairedAgents.you') }]),
              ...(credential.allTeams ? [{ label: t('pairedAgents.teamsTitle'), value: t('pairedAgents.allTeams') }] : []),
              ...(!credential.allTeams && credential.teams?.length
                ? [{ label: t('pairedAgents.teamsTitle'), value: credential.teams.map((team) => team.name).join(', ') }]
                : []),
              { label: t('pairedAgents.pairedOn'), value: formatCredentialDate(credential.createdAt, i18n.language) },
              {
                label: lifecycle === 'revoked' ? t('pairedAgents.revoked') : t('pairedAgents.expires'),
                value: formatCredentialDate(credential.revokedAt ?? credential.expiresAt, i18n.language),
              },
              { label: t('pairedAgents.lastUsed'), value: formatLastUsed(credential.lastUsedAt, i18n.language, t) },
            ]}
          />
        </div>
      </Card>
    </div>
  )
}
