import { useTranslation } from 'react-i18next'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { ChoiceGroup, type ChoiceOption } from '../../shared/ChoiceGroup'
import { TRIGGER_TYPE_ICON_NAMES } from './trigger-presentation'

type TriggerType = AgentTriggerRecord['type']

type TriggerTypePickerProps = {
  agentTarget?: boolean
  onChange: (type: TriggerType) => void
  value: TriggerType
}

const makeOption = (
  value: TriggerType,
  label: string,
  description: string,
): ChoiceOption<TriggerType> => ({
  description,
  icon: <Icon name={TRIGGER_TYPE_ICON_NAMES[value]} size="sm" />,
  label,
  value,
})

const typeOptions = (t: (key: string) => string): Array<ChoiceOption<TriggerType>> => [
  makeOption('manual', t('types.manual'), t('picker.manual')),
  makeOption('scheduled', 'Schedule', 'Runs on a repeating schedule or once at a set time.'),
  makeOption('interval', t('types.interval'), t('picker.interval')),
  makeOption('webhook', t('types.webhook'), t('picker.webhook')),
  makeOption('event', t('types.event'), t('picker.event')),
]

const agentOptions = (t: (key: string) => string): Array<ChoiceOption<TriggerType>> => [
  makeOption('ticket_changed', t('types.ticketChange'), t('picker.ticketChange')),
  makeOption('document_changed', t('types.documentChange'), t('picker.documentChange')),
]

export const TriggerTypePicker = ({ agentTarget = false, onChange, value }: TriggerTypePickerProps) => {
  const { t } = useTranslation('triggers')
  const options = typeOptions(t)
  return (
    <ChoiceGroup
      label={t('picker.triggerType')}
      labelHidden
      onChange={onChange}
      options={agentTarget ? [...options, ...agentOptions(t)] : options}
      value={value}
      variant="card"
    />
  )
}
