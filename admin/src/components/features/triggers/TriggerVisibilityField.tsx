import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { TabBar } from '../../primitives/TabBar'
import { fieldLabelClass } from './trigger-config'
import type { TriggerVisibility } from './trigger-visibility'

/**
 * Whose a trigger is (docs/standards/trigger-visibility.md): the one choice
 * that decides who sees it and whose access its runs have. The sentence under
 * the choice says both for the option that is picked, so nobody has to open
 * the other one to learn what they are giving the agent.
 */
export const TriggerVisibilityField = ({ manual, onChange, value }: {
  manual: boolean
  onChange: (visibility: TriggerVisibility) => void
  value: TriggerVisibility
}) => {
  const { t } = useTranslation('triggers')
  const helpId = useId()
  return (
    <div className="grid gap-1.5 md:col-span-2" data-testid="trigger-visibility">
      <div className={fieldLabelClass}>{t('visibility.label')}</div>
      <TabBar
        ariaDescribedBy={helpId}
        ariaLabel={t('visibility.label')}
        collapse="never"
        fullWidth
        items={[
          { label: t('visibility.private'), value: 'private' },
          { label: t('visibility.team'), value: 'team' },
        ]}
        onChange={onChange}
        role="radiogroup"
        value={value}
      />
      <p aria-live="polite" className="text-xs leading-5 text-[color:var(--tx3)]" id={helpId}>
        {t(value === 'private' ? 'visibility.privateHelp'
          : manual ? 'visibility.teamManualHelp' : 'visibility.teamHelp')}
      </p>
    </div>
  )
}

/** The same fact beside a trigger's name, in a list and on its page. Said only for a private one. */
export const TriggerVisibilityPill = ({ visibility }: { visibility?: TriggerVisibility }) => {
  const { t } = useTranslation('triggers')
  return visibility === 'private' ? (
    <Pill radius="chip" size="sm" title={t('visibility.privateTitle')} uppercase={false}>
      <Icon className="mr-1 h-3 w-3" name="lock" size="xs" />
      {t('visibility.private')}
    </Pill>
  ) : null
}
