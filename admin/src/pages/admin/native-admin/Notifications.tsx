import { ALWAYS_ON_SUPERVISOR_CONCERN_KIND, SUPERVISOR_CONCERN_KINDS } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useNotificationSettings } from '../../../components/features/notifications/useNotificationSettings'
import { conversationName, mutedConversations } from '../../../components/features/notifications/muted-conversations'
import { useNotificationPreferences } from '../../../components/features/notifications/useNotificationPreferences'
import { useSupervisorAlertKinds } from '../../../components/features/supervision/SupervisorAlertKindsSection'
import { AdminContent, useAdminList } from './AdminContent'

type Settings = ReturnType<typeof useNotificationSettings>

export default function Notifications({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const settings = useNotificationSettings()
  if (!settings.me) return <AdminContent title={t('notifications.title')} items={[{ id: 'loading', kind: 'loading' }]}
    publish={publish} />
  return <Preferences key={settings.me.user.id} settings={settings} publish={publish} />
}

function useMuted(settings: Settings): AdminItem[] {
  const { t } = useTranslation('settings')
  const { state } = useAdminList()
  const { channelsQuery, channels, setChannelMute, channelMuteOverrides, unmute, channelFeedback } = settings
  const rows: AdminItem[] = [{ id: 'muted', kind: 'row', label: t('notifications.mutedLabel') }]
  const progress = state(channelsQuery, t('notifications.mutedLoadFailed'))
  const muted = mutedConversations(channels, channelMuteOverrides)
  if (progress) rows.push(...progress)
  else if (!muted.length) rows.push({ id: 'empty', kind: 'empty', label: t('notifications.mutedEmpty') })
  else for (const channel of muted) {
    const pending = setChannelMute.isPending && setChannelMute.variables?.channelId === channel.id
    rows.push({ id: 'mute-' + channel.id, kind: 'button', disabled: pending,
      label: pending ? t('notifications.unmuting') : t('notifications.unmuteLabel', { name: conversationName(channel) }),
      run: () => void unmute(channel.id) })
  }
  if (channelFeedback) rows.push({ id: 'muted-feedback', kind: 'notice', label: channelFeedback.message,
    tone: channelFeedback.kind === 'error' ? 'danger' : 'success' })
  return rows
}

// A fixed date keeps the native time picker independent of today's daylight-saving transition.
// Only the wall-clock hours and minutes go into the selected notification time zone.
function clock(id: string, label: string, value: string, change: (next: string) => void): AdminItem {
  const [hours = 0, minutes = 0] = value.split(':').map(Number)
  return { id, kind: 'clock', label, value: String(new Date(2024, 0, 1, hours, minutes).getTime()),
    run: next => change(new Date(next).toTimeString().slice(0, 5)) }
}

function Preferences({ settings, publish }: AdminPublisher & { settings: Settings }) {
  const { t } = useTranslation('settings')
  const { me, updatePreferences, browserTimeZone, focusModeEnabled, focusModeUpdating, setFocusModeEnabled } = settings
  const preferences = me?.user.preferences ?? {}
  const { values, change, switchTo, timeZoneOptions, preferenceFeedback, queue, isOrganizationAdmin } =
    useNotificationPreferences({ preferences, browserTimeZone, updatePreferences })
  const supervisor = useSupervisorAlertKinds({ preferences, updatePreferences })
  const muted = useMuted(settings)
  const items: AdminItem[] = [
    { id: 'focus', kind: 'switchRow', label: t('notifications.pauseDistractions'), checked: focusModeEnabled,
      detail: t(focusModeEnabled ? 'notifications.focusEnabledDescription' : 'notifications.focusDisabledDescription'),
      run: focusModeUpdating ? undefined : () => setFocusModeEnabled(!focusModeEnabled) },
    { id: 'push', kind: 'row', label: t('notifications.push'), detail: t('notifications.deliveryDescription') },
    { id: 'pushEnabled', kind: 'switchRow', label: t('notifications.pushEnabled'), checked: values.pushEnabled,
      run: () => change({ pushEnabled: !values.pushEnabled }) },
  ]
  const switches = [
    ['pushMessages', 'channelMessages', 'channelMessagesDescription'],
    ['pushMentions', 'mentions', 'mentionsDescription'],
    ['pushBudgetAlerts', 'budgetAlerts', 'budgetPushDescription'],
    ['pushTriggerHealth', 'scheduledFailures', 'scheduledFailuresDescription'],
    ['pushAssignedWork', 'assignedWork', 'assignedWorkDescription'],
    ['pushPublishedKnowledge', 'publishedKnowledge', 'publishedKnowledgeDescription'],
    ['pushClientsAttention', 'clientsAttention', 'clientsAttentionDescription'],
    ['pushCodingSessions', 'codingSessions', 'codingSessionsDescription'],
    ['pushShowMessagePreviews', 'showMessagePreviews', 'showMessagePreviewsDescription'],
  ] as const
  for (const [id, label, description] of switches) {
    if (id === 'pushBudgetAlerts' && !isOrganizationAdmin) continue
    items.push({ id, kind: 'switchRow', checked: values[id], label: t(`notifications.${label}`),
      detail: t(`notifications.${description}`), run: values.pushEnabled ? () => switchTo(id)(!values[id]) : undefined })
  }
  items.push({ id: 'quiet', kind: 'switchRow', label: t('notifications.quietHours'),
    checked: values.quietHoursEnabled, run: () => change({ quietHoursEnabled: !values.quietHoursEnabled }) })
  if (values.quietHoursEnabled) items.push(
    clock('start', t('notifications.start'), values.quietStart, quietStart => change({ quietStart })),
    clock('end', t('notifications.end'), values.quietEnd, quietEnd => change({ quietEnd })),
    { id: 'zone', kind: 'select', label: t('notifications.timezone'), selected: values.quietTimezone,
      choices: timeZoneOptions.map(id => ({ id, label: id, run: () => change({ quietTimezone: id }) })) },
  )
  if (queue.saving) items.push({ id: 'saving', kind: 'loading', label: t('common.saving') })
  if (preferenceFeedback) items.push({ id: 'preference-error', kind: 'notice', tone: 'danger', label: preferenceFeedback.message })
  if (supervisor.visible) {
    items.push({ id: 'supervision', kind: 'row', label: supervisor.word('title'), detail: supervisor.word('description') })
    for (const kind of SUPERVISOR_CONCERN_KINDS) {
      const selected = supervisor.chosen.has(kind)
      items.push({ id: 'alert-' + kind, kind: 'switchRow', label: supervisor.word(`kinds.${kind}.label`),
        detail: supervisor.word(`kinds.${kind}.description`), checked: selected,
        run: kind === ALWAYS_ON_SUPERVISOR_CONCERN_KIND || updatePreferences.isPending
          ? undefined : () => supervisor.toggle(kind, !selected) })
    }
    if (supervisor.failure) items.push({ id: 'supervision-error', kind: 'notice', tone: 'danger', label: supervisor.failure })
  }
  return <AdminContent title={t('notifications.title')} items={[...items, ...muted]} publish={publish} />
}
