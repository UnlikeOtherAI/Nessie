import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailAutomationAction, MailAutomationSettings } from '@nessie/schemas'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { AgentAvatar } from '../../shared/AgentAvatar'

/** The shared radio menu owns keyboard selection, focus, Escape and phone sheets. */
export const MailActionChoice = ({ value, onChange, label, agents, disabled, inherit = true }: {
  value: MailAutomationAction
  onChange: (value: MailAutomationAction) => void
  label: string
  agents: MailAutomationSettings['agents']
  disabled: boolean
  inherit?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const { token } = useAuthSession()
  const menu = useContextMenu()
  const anchor = useRef<HTMLButtonElement>(null)
  const avatar = (id: string) => <AgentAvatar agentId={id} size={24} token={token} />
  const choices = [
    ...(inherit ? [{ id: 'inherit', name: t('mailAutomation.inherit') }] : []),
    { id: 'none', name: t('mailAutomation.none') }, ...agents,
  ]
  const selected = choices.find((choice) => choice.id === value)
  const items: ContextMenuItem[] = choices.map((choice) => ({
    kind: 'radio', id: choice.id, label: choice.name, checked: choice.id === value,
    leading: choice.id !== 'none' && choice.id !== 'inherit' ? avatar(choice.id) : undefined,
    onSelect: () => onChange(choice.id),
  }))
  return <>
    <button type="button" ref={anchor} disabled={disabled} aria-label={label}
      aria-haspopup="menu" aria-expanded={Boolean(menu.anchor)} data-value={value}
      className="admin-input flex min-h-11! w-full items-center gap-2 text-left sm:w-64"
      onClick={(event) => menu.openFor(event.currentTarget)}>
      {selected && selected.id !== 'none' && selected.id !== 'inherit' ? avatar(selected.id) : null}
      <span className="min-w-0 flex-1 truncate">{selected?.name ?? t('mailAutomation.none')}</span>
      <span aria-hidden="true">▾</span>
    </button>
    <ContextMenu anchor={menu.anchor} items={items} label={label} onClose={menu.close}
      returnFocusRef={anchor} placement="bottom-start" />
  </>
}
