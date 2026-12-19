import type { IconName } from '../theme/icons.generated'

export type NessieConversationRowProps = {
  title: string
  preview?: string
  time?: string
  unreadCount?: number
  sourceIcon?: IconName
  sourceLabel?: string
  isSelected?: boolean
  runningLabel?: string
  failedLabel?: string
  unreadLabel?: string
  onPress: () => void
}

export function conversationRowProps(props: NessieConversationRowProps) {
  const { title, preview, time, unreadCount = 0, sourceIcon, sourceLabel, isSelected = false } = props
  const source = sourceIcon && sourceLabel?.trim() ? sourceLabel : undefined
  const state = props.runningLabel?.trim() ? props.runningLabel : props.failedLabel
  const detail = [state, preview].filter((value) => value?.trim())
  const count = unreadCount > 0 ? (props.unreadLabel?.trim() ? props.unreadLabel : String(unreadCount)) : undefined
  return {
    title,
    subtitle: detail.length ? detail.join(' · ') : undefined,
    meta: time?.trim() ? time : undefined,
    leading: sourceIcon && source ? { kind: 'icon' as const, name: sourceIcon } : undefined,
    accessory: unreadCount > 0 ? { kind: 'badge' as const, count: unreadCount } : undefined,
    isEmphasized: unreadCount > 0,
    isSelected,
    accessibilityLabel: [title, source, state, preview, time, count].filter((value) => value?.trim()).join(', '),
    onPress: props.onPress,
  }
}
