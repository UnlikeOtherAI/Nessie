import { useEffect } from 'react'
import { subscribeDesktopMailCommand } from '../../../lib/desktop-chrome'

type MailboxKeyboardShortcutsOptions = {
  enabled: boolean
  onArchive?: () => void
  onCompose?: () => void
  onFlag?: () => void
  onFocusSearch?: () => void
  onForward?: () => void
  onMoveThread?: (direction: -1 | 1) => void
  onReply?: () => void
  onReplyAll?: () => void
  onToggleUnread?: () => void
  onTrash?: () => void
}

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'))
}

export const useMailboxKeyboardShortcuts = ({
  enabled,
  onArchive,
  onCompose,
  onFlag,
  onFocusSearch,
  onForward,
  onMoveThread,
  onReply,
  onReplyAll,
  onToggleUnread,
  onTrash,
}: MailboxKeyboardShortcutsOptions) => {
  useEffect(() => {
    if (!enabled) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target)) return
      const key = event.key
      if (key === 'j') {
        event.preventDefault()
        onMoveThread?.(1)
      } else if (key === 'k') {
        event.preventDefault()
        onMoveThread?.(-1)
      } else if (key === 'e') {
        event.preventDefault()
        onArchive?.()
      } else if (key === '#') {
        event.preventDefault()
        onTrash?.()
      } else if (key === 's') {
        event.preventDefault()
        onFlag?.()
      } else if (key === 'u') {
        event.preventDefault()
        onToggleUnread?.()
      } else if (key === 'r') {
        event.preventDefault()
        onReply?.()
      } else if (key === 'a') {
        event.preventDefault()
        onReplyAll?.()
      } else if (key === 'f') {
        event.preventDefault()
        onForward?.()
      } else if (key === 'c') {
        event.preventDefault()
        onCompose?.()
      } else if (key === '/') {
        event.preventDefault()
        onFocusSearch?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    enabled,
    onArchive,
    onCompose,
    onFlag,
    onFocusSearch,
    onForward,
    onMoveThread,
    onReply,
    onReplyAll,
    onToggleUnread,
    onTrash,
  ])

  useEffect(() => {
    if (!enabled) return
    return subscribeDesktopMailCommand((command) => {
      if (command === 'new_email') onCompose?.()
      else if (command === 'reply') onReply?.()
      else if (command === 'reply_all') onReplyAll?.()
      else if (command === 'forward') onForward?.()
      else if (command === 'archive') onArchive?.()
      else if (command === 'mark_unread') onToggleUnread?.()
      else if (command === 'flag') onFlag?.()
    })
  }, [enabled, onArchive, onCompose, onFlag, onForward, onReply, onReplyAll, onToggleUnread])
}
