import type { AgentVisibility } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { TabBar, type TabBarItem } from '../../primitives/TabBar'
import { SectionLabel } from '../../primitives/SectionLabel'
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
  const visibilityOptions: ReadonlyArray<TabBarItem<AgentVisibility>> = [
    { label: t('visibility.private'), title: t('visibility.privateTitle'), value: 'private' },
    { label: t('visibility.shared'), title: t('visibility.sharedTitle'), value: 'team' },
  ]
  return (
  <div className="grid gap-2">
    <div className="flex items-center justify-between gap-3">
      <SectionLabel size="sm">{t('visibility.title')}</SectionLabel>
      {readOnly ? <AgentVisibilityPill visibility={value} /> : null}
    </div>
    {readOnly ? null : (
      <TabBar
        ariaLabel={t('visibility.ariaLabel')}
        fullWidth
        items={visibilityOptions}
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
