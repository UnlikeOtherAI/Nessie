import type { AgentVisibility } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { activeTeam } from '../../../lib/teams'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'

type AgentVisibilityPickerProps = {
  /** The agent's name as typed so far; the question reads without it until there is one. */
  name?: string
  onChange: (visibility: AgentVisibility) => void
  readOnly?: boolean
  value: AgentVisibility
}

/**
 * Who a new agent will work for: just the person hiring it, or the whole
 * selected team. The one control for that choice wherever an agent is hired —
 * the Agent Store's hire dialog, the draft beside Describe the job, and
 * Advanced — so it is never drawn a second way. It is fixed once the agent
 * exists, which the control says rather than leaves to be discovered.
 */
export const AgentVisibilityPicker = ({
  name,
  onChange,
  readOnly = false,
  value,
}: AgentVisibilityPickerProps) => {
  const { t } = useTranslation('agents')
  const team = activeTeam(useOptionalAuthSession()?.me ?? null)?.label ?? null
  const trimmed = name?.trim() ?? ''
  const legend = trimmed ? t('hireFor.legend', { name: trimmed }) : t('hireFor.legendUnnamed')
  const help = value === 'private'
    ? t('hireFor.meHelp')
    : team ? t('hireFor.teamHelp', { team }) : t('hireFor.teamHelpUnnamed')
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" data-testid="agent-hire-for">
      <legend className="mb-2 p-0 text-sm font-medium text-[color:var(--tx)]">{legend}</legend>
      {readOnly ? <div><AgentVisibilityPill visibility={value} /></div> : (
        <TabBar
          ariaLabel={legend}
          fullWidth
          items={[
            { label: t('hireFor.me'), value: 'private' },
            { label: t('hireFor.team'), value: 'team' },
          ]}
          onChange={onChange}
          role="radiogroup"
          value={value}
        />
      )}
      <p className="text-sm leading-6 text-[color:var(--tx2)]">{help}</p>
      <p className="text-sm leading-6 text-[color:var(--tx2)]">{t('hireFor.locked')}</p>
    </fieldset>
  )
}
