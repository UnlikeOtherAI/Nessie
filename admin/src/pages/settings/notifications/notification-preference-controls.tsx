import { Switch } from '../../../components/primitives/Switch'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'

type PushPreferenceCardProps = {
  disabled: boolean
  pushAssignedWork: boolean
  pushBudgetAlerts: boolean
  pushClientsAttention: boolean
  setPushClientsAttention: (value: boolean) => void
  pushCodingSessions: boolean
  setPushCodingSessions: (value: boolean) => void
  pushTriggerHealth: boolean
  setPushTriggerHealth: (value: boolean) => void
  pushEnabled: boolean
  pushMentions: boolean
  pushMessages: boolean
  pushShowMessagePreviews: boolean
  pushPublishedKnowledge: boolean
  setPushAssignedWork: (next: boolean) => void
  setPushBudgetAlerts: (next: boolean) => void
  setPushEnabled: (next: boolean) => void
  setPushMentions: (next: boolean) => void
  setPushMessages: (next: boolean) => void
  setPushShowMessagePreviews: (next: boolean) => void
  setPushPublishedKnowledge: (next: boolean) => void
  /**
   * Budget alerts go to an organisation's owners only, so the toggle is shown
   * only to one (plan §6.2); anyone else keeps their stored value untouched.
   */
  showBudgetAlerts: boolean
}

export const PushPreferenceCard = ({
  disabled,
  pushAssignedWork,
  pushBudgetAlerts,
  pushClientsAttention,
  setPushClientsAttention,
  pushCodingSessions,
  setPushCodingSessions,
  pushTriggerHealth,
  setPushTriggerHealth,
  pushEnabled,
  pushMentions,
  pushMessages,
  pushShowMessagePreviews,
  pushPublishedKnowledge,
  setPushAssignedWork,
  setPushBudgetAlerts,
  setPushEnabled,
  setPushMentions,
  setPushMessages,
  setPushShowMessagePreviews,
  setPushPublishedKnowledge,
  showBudgetAlerts,
}: PushPreferenceCardProps) => {
  const { t } = useTranslation('settings')
  return (
  <SettingsGroup description={t('notifications.deliveryDescription')} title={t('notifications.push')}>
    <SettingsRow layout="compact-action" description={pushEnabled ? t('common.enabled') : t('common.disabled')} title={t('notifications.pushEnabled')}>
      <Switch
        checked={pushEnabled}
        disabled={disabled}
        label={t('notifications.togglePush')}
        onChange={setPushEnabled}
      />
    </SettingsRow>
    {[
      {
        checked: pushMessages,
        description: t('notifications.channelMessagesDescription'),
        label: t('notifications.channelMessages'),
        onChange: setPushMessages,
      },
      {
        checked: pushMentions,
        description: t('notifications.mentionsDescription'),
        label: t('notifications.mentions'),
        onChange: setPushMentions,
      },
      ...(showBudgetAlerts
        ? [{
          checked: pushBudgetAlerts,
          description: t('notifications.budgetPushDescription'),
          label: t('notifications.budgetAlerts'),
          onChange: setPushBudgetAlerts,
        }]
        : []),
      {
        checked: pushTriggerHealth,
        description: t('notifications.scheduledFailuresDescription'),
        label: t('notifications.scheduledFailures'),
        onChange: setPushTriggerHealth,
      },
      {
        checked: pushAssignedWork,
        description: t('notifications.assignedWorkDescription'),
        label: t('notifications.assignedWork'),
        onChange: setPushAssignedWork,
      },
      {
        checked: pushPublishedKnowledge,
        description: t('notifications.publishedKnowledgeDescription'),
        label: t('notifications.publishedKnowledge'),
        onChange: setPushPublishedKnowledge,
      },
      {
        checked: pushClientsAttention,
        description: t('notifications.clientsAttentionDescription'),
        label: t('notifications.clientsAttention'),
        onChange: setPushClientsAttention,
      },
      {
        checked: pushCodingSessions,
        description: t('notifications.codingSessionsDescription'),
        label: t('notifications.codingSessions'),
        onChange: setPushCodingSessions,
      },
    ].map((preference) => (
      <SettingsRow
        description={preference.description}
        key={preference.label}
        layout="compact-action"
        title={preference.label}
      >
        <Switch
          checked={preference.checked}
          disabled={!pushEnabled || disabled}
          label={t('notifications.toggleSpecific', { label: preference.label })}
          onChange={preference.onChange}
        />
      </SettingsRow>
    ))}
    <SettingsRow
      description={t('notifications.showMessagePreviewsDescription')}
      layout="compact-action"
      title={t('notifications.showMessagePreviews')}
    >
      <Switch
        checked={pushShowMessagePreviews}
        disabled={!pushEnabled || disabled}
        label={t('notifications.toggleMessagePreviews')}
        onChange={setPushShowMessagePreviews}
      />
    </SettingsRow>
  </SettingsGroup>
  )
}
