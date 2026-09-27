import { useTranslation } from 'react-i18next'
import type { MailboxConnectionScope, TeamRecord } from '../../../lib/api-client'

type MailboxConnectionIdentityFieldsProps = {
  label: string
  onLabelChange: (value: string) => void
  onTeamChange: (value: string) => void
  scope: MailboxConnectionScope
  teamId: string
  teams: TeamRecord[]
}

/**
 * The optional human name and team destination belong to the mailbox identity,
 * so the address-first and advanced paths share these controls verbatim.
 */
export const MailboxConnectionIdentityFields = ({
  label,
  onLabelChange,
  onTeamChange,
  scope,
  teamId,
  teams,
}: MailboxConnectionIdentityFieldsProps) => {
  const { t } = useTranslation('mailConnections')
  return (
  <>
    {scope === 'team' ? (
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.shareTeam')}</span>
        <select
          className="admin-input"
          onChange={(event) => onTeamChange(event.target.value)}
          required
          value={teamId}
        >
          <option value="">{t('setup.chooseTeam')}</option>
          {teams.map((team) => (
            <option key={team.id} value={team.id}>{team.name}</option>
          ))}
        </select>
      </label>
    ) : null}
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)]">
        {t('setup.nameConnection')} <span className="text-[color:var(--tx3)]">({t('setup.optional')})</span>
      </span>
      <input
        className="admin-input"
        onChange={(event) => onLabelChange(event.target.value)}
        placeholder={scope === 'team' ? t('setup.supportInbox') : t('setup.workEmail')}
        value={label}
      />
    </label>
  </>
  )
}
