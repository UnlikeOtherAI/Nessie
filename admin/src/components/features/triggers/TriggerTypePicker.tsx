import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { ChoiceGroup, type ChoiceOption } from '../../shared/ChoiceGroup'
import { TRIGGER_TYPE_ICONS } from './trigger-presentation'

/**
 * Radio-card picker for the trigger type in create mode. Each card explains
 * what the type does so operators do not need to know the internals.
 *
 * It serves the agent and the workflow editors alike, and a ticket or
 * document trigger wakes an agent in a project channel — a workflow cannot
 * hold either (docs/standards/ticket-work.md → "Nothing is half-exposed") — so
 * "Ticket change" and "Document change" are offered for an agent target only.
 */

type TriggerType = AgentTriggerRecord['type']

type TriggerTypePickerProps = {
  /** True for an agent target: the only target a ticket or document trigger can wake. */
  agentTarget?: boolean
  onChange: (type: TriggerType) => void
  value: TriggerType
}

/** The types only an agent can hold. */
export const AGENT_ONLY_TRIGGER_TYPES: readonly TriggerType[] = ['ticket_changed', 'document_changed']

const typeOptions = (t: (key: string) => string): Array<ChoiceOption<TriggerType>> => [
  {
    value: 'manual',
    label: t('types.manual'),
    description: t('picker.manual'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.manual} />,
  },
  {
    value: 'scheduled',
    label: 'Schedule',
    description: 'Runs on a repeating schedule or once at a set time.',
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.scheduled} />,
  },
  {
    value: 'interval',
    label: t('types.interval'),
    description: t('picker.interval'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.interval} />,
  },
  {
    value: 'webhook',
    label: t('types.webhook'),
    description: t('picker.webhook'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.webhook} />,
  },
  {
    value: 'event',
    label: t('types.event'),
    description: t('picker.event'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.event} />,
  },
]

const agentOptions = (t: (key: string) => string): Array<ChoiceOption<TriggerType>> => [
  {
    value: 'ticket_changed',
    label: t('types.ticketChange'),
    description: t('picker.ticketChange'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.ticket_changed} />,
  },
  {
    value: 'document_changed',
    label: t('types.documentChange'),
    description: t('picker.documentChange'),
    icon: <FontAwesomeIcon icon={TRIGGER_TYPE_ICONS.document_changed} />,
  },
]

export const TriggerTypePicker = ({ agentTarget = false, onChange, value }: TriggerTypePickerProps) => {
  const { t } = useTranslation('triggers')
  const options = typeOptions(t)
  return <ChoiceGroup
    label={t('picker.triggerType')}
    labelHidden
    onChange={onChange}
    options={agentTarget ? [...options, ...agentOptions(t)] : options}
    value={value}
    variant="card"
  />
}
