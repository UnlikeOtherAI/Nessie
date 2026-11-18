import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Row, RowList } from '../../../shared/RowList'
import {
  ownComputersSentence,
  teamOwnComputersSentence,
  type ModelsHomeData,
  type ModelsLevel,
  type ModelsTeam,
} from './models-home-model'

const RowIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
    <Icon name={name} size="sm" />
  </span>
)

/** A row's one-line state. It wraps on a phone rather than cutting the sentence short. */
const RowSentence = ({ children }: { children: string }) => (
  <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{children}</span>
)

type OwnComputersRowsProps = {
  onRetry?: ((level: ModelsLevel) => void) | undefined
  onChange: (level: ModelsLevel, enabled: boolean) => void
  /** The organisation's: teams may not set their own. */
  onLockChange: (locked: boolean) => void
  ownComputers: ModelsHomeData['ownComputers']
  team: ModelsTeam | null
}

/**
 * AI on people's own computers: set once, revisited rarely, so each row says
 * where it stands and carries its own switch. Somebody who neither sees nor
 * sets the policy is not shown a row about it.
 */
export const OwnComputersRows = ({ onRetry, onChange, onLockChange, ownComputers, team }: OwnComputersRowsProps) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const { organisation } = ownComputers
  const teamPolicy = organisation.standing === 'allowed' && !organisation.lockedForTeams ? ownComputers.team : null
  const retry = (level: ModelsLevel) => onRetry && (
    <button className="admin-button admin-button-secondary" onClick={() => onRetry(level)} type="button">
      {commonT('retry')}
    </button>
  )
  return (
    <RowList label={t('rows.label')}>
      <Row
        leading={<RowIcon name="computer" />}
        title={t('rows.ownComputers.title')}
        wrapTitle
        trailing={organisation.standing === 'allowed' ? (
          <Switch
            checked={organisation.enabled}
            disabled={!organisation.canEdit}
            label={t(organisation.enabled ? 'rows.ownComputers.turnOff' : 'rows.ownComputers.turnOn')}
            onChange={(enabled) => onChange('organisation', enabled)}
          />
        ) : organisation.standing === 'unavailable' ? retry('organisation') : null}
      >
        <RowSentence>{ownComputersSentence(organisation, t)}</RowSentence>
      </Row>
      {/* Its own row, so the switches line up at the list's edge. */}
      {organisation.standing === 'allowed' ? (
        <Row
          title={t('rows.ownComputers.lock')}
          wrapTitle
          trailing={(
            <Switch checked={organisation.lockedForTeams} disabled={!organisation.canEdit} label={t('rows.ownComputers.lock')} onChange={onLockChange} />
          )}
        />
      ) : null}
      {/* A team that may answer for itself; under the lock it has no answer of its own to show. */}
      {team && teamPolicy && (teamPolicy.standing !== 'allowed' || teamPolicy.canEdit) ? (
        <Row
          data={{ 'data-testid': 'models-team-own-computers' }}
          title={t('rows.ownComputers.teamTitle', { team: team.name })}
          wrapTitle
          trailing={teamPolicy.standing === 'allowed' ? (
            <Switch
              checked={teamPolicy.enabled}
              label={t(
                teamPolicy.enabled ? 'rows.ownComputers.teamTurnOff' : 'rows.ownComputers.teamTurnOn',
                { team: team.name },
              )}
              onChange={(enabled) => onChange('team', enabled)}
            />
          ) : teamPolicy.standing === 'unavailable' ? retry('team') : null}
        >
          <RowSentence>{teamOwnComputersSentence(teamPolicy, team, t)}</RowSentence>
        </Row>
      ) : null}
    </RowList>
  )
}
