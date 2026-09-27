import type { AgentVisibility } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../primitives/TabBar'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'

type AgentVisibilityPickerProps = {
  onChange: (visibility: AgentVisibility) => void
  readOnly?: boolean
  value: AgentVisibility
}

export const AgentVisibilityPicker = ({
  onChange,
  readOnly = false,
  value,
}: AgentVisibilityPickerProps) => {
  const { t } = useTranslation('agents')
  return (
  // The section around it is titled Visibility; the picker does not repeat it.
  <div className="grid gap-2">
    {readOnly ? <div><AgentVisibilityPill visibility={value} /></div> : (
      <TabBar
        ariaLabel={t('visibility.ariaLabel')}
        fullWidth
        items={[
          { label: t('visibility.private'), title: t('visibility.privateTitle'), value: 'private' },
          { label: t('visibility.shared'), title: t('visibility.sharedTitle'), value: 'team' },
        ]}
        onChange={onChange}
        role="radiogroup"
        value={value}
      />
    )}
    <p className="text-sm leading-6 text-[color:var(--tx2)]">
      {value === 'private'
        ? t('visibility.privateHelp')
        : t('visibility.sharedHelp')}
    </p>
    {readOnly ? (
      <p className="text-xs leading-5 text-[color:var(--tx3)]">
        {t('visibility.lockedHelp')}
      </p>
    ) : null}
  </div>
  )
}
