import { useTranslation } from 'react-i18next'

import type { AgentSetupMode } from '../../../../facades/auth/hooks'
import { TabBar } from '../../../primitives/TabBar'

type AgentSetupModeSwitchProps = {
  onChange: (mode: AgentSetupMode) => void
  value: AgentSetupMode
}

/**
 * Simple or Advanced, on an agent's Settings tab. One form sits behind both,
 * so this only changes how much of it is on screen.
 */
export const AgentSetupModeSwitch = ({ onChange, value }: AgentSetupModeSwitchProps) => {
  const { t } = useTranslation('agentSetup')
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="agent-setup-mode">
      <p className="min-w-0 text-sm leading-6 text-[color:var(--tx2)]">
        {t(value === 'simple' ? 'mode.simpleHelp' : 'mode.advancedHelp')}
      </p>
      <TabBar
        ariaLabel={t('mode.ariaLabel')}
        collapse="never"
        items={[
          { label: t('mode.simple'), testId: 'agent-setup-mode-simple', value: 'simple' },
          { label: t('mode.advanced'), testId: 'agent-setup-mode-advanced', value: 'advanced' },
        ]}
        onChange={onChange}
        role="radiogroup"
        touchTarget
        value={value}
      />
    </div>
  )
}
