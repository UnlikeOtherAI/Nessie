import { useAuthSession } from '../../providers/auth-session-context'
import { useRef, useState, type RefObject } from 'react'
import { Icon } from '../../components/primitives/icons'
import { Popover } from '../../components/overlays/Popover'
import { NEW_WEBSITE_PATH } from '../../navigation/knowledge-document-path'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { RailTooltip } from './RailTooltip'
import { useTransientMenu } from './TransientMenuContext'
import { useTranslation } from 'react-i18next'

type CreateMenuTriggerProps = {
  onCreateAgent: () => void
  onCreateChannel: () => void
  onCreateMessage: () => void
  onCreateProject: () => void
  /** Absent when the person has no project to put a ticket in: no row then. */
  onCreateTicket?: () => void
}

type CreateMenuPopoverProps = CreateMenuTriggerProps & {
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  open: boolean
}

const actionRowClassName = [
  'group flex w-full items-center gap-3 rounded-lg p-2 text-left',
  'transition-colors hover:bg-[color:var(--overlay-weak)] focus-visible:bg-[color:var(--overlay-weak)]',
].join(' ')

const panelClassName = [
  'frosted-menu-panel w-[272px] overflow-hidden rounded-xl border p-2',
].join(' ')

const CreateMenuPopover = ({
  anchorRef,
  onClose,
  onCreateAgent,
  onCreateChannel,
  onCreateMessage,
  onCreateProject,
  onCreateTicket,
  open,
}: CreateMenuPopoverProps) => {
  const { t } = useTranslation('shell')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  const allowed = me?.context.allowedSections
  const canCreateProject = allowed?.includes('projects') !== false && me?.context.standing !== 'guest'
  const select = (action: () => void) => {
    onClose()
    action()
  }

  return (
    <Popover
      anchorRef={anchorRef}
      anchorOrigin
      className={panelClassName}
      label={t('create.title')}
      onClose={onClose}
      open={open}
      placement="right"
      role="menu"
    >
      <h2 className="px-1.5 pb-2 pt-1 text-sm font-semibold text-[color:var(--tx)]">{t('create.title')}</h2>
      <button className={actionRowClassName} onClick={() => select(onCreateMessage)} type="button">
        <span className="create-menu-icon create-menu-icon-message" aria-hidden="true">
          <Icon name="squarePen" size="md" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.message')}</span>
          <span className="block text-xs text-[color:var(--tx3)]">{t('create.messageDescription')}</span>
        </span>
      </button>
      {allowed?.includes('projects') !== false && onCreateTicket ? (
        <button className={actionRowClassName} onClick={() => select(onCreateTicket)} type="button">
          <span className="create-menu-icon create-menu-icon-ticket" aria-hidden="true">
            <Icon name="ticket" size="md" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.ticket')}</span>
            <span className="block text-xs text-[color:var(--tx3)]">{t('create.ticketDescription')}</span>
          </span>
        </button>
      ) : null}
      <button className={actionRowClassName} onClick={() => select(onCreateChannel)} type="button">
        <span className="create-menu-icon create-menu-icon-channel" aria-hidden="true">
          <Icon name="hash" size="md" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.channel')}</span>
          <span className="block text-xs text-[color:var(--tx3)]">{t('create.channelDescription')}</span>
        </span>
      </button>
      {canCreateProject && <button className={actionRowClassName} onClick={() => select(onCreateProject)} type="button">
        <span className="create-menu-icon create-menu-icon-project" aria-hidden="true">
          <Icon name="folderPlus" size="md" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.project')}</span>
          <span className="block text-xs text-[color:var(--tx3)]">{t('create.projectDescription')}</span>
        </span>
      </button>}
      {me?.context.standing !== 'guest' ? (
        <button className={actionRowClassName} onClick={() => select(() => void openRoute(NEW_WEBSITE_PATH))} type="button">
          <span className="create-menu-icon create-menu-icon-website" aria-hidden="true">
            <Icon name="penTool" size="md" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.website')}</span>
            <span className="block text-xs text-[color:var(--tx3)]">{t('create.websiteDescription')}</span>
          </span>
        </button>
      ) : null}
      {allowed?.includes('admin') !== false && <button className={actionRowClassName} onClick={() => select(onCreateAgent)} type="button">
        <span className="create-menu-icon create-menu-icon-agent" aria-hidden="true">
          <Icon name="bot" size="md" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[color:var(--tx)]">{t('create.agent')}</span>
          <span className="block text-xs text-[color:var(--tx3)]">{t('create.agentDescription')}</span>
        </span>
      </button>}
    </Popover>
  )
}

// The native phone sheet and this desktop/web menu both call the shell's
// creation handlers. The presentation changes by device; the action boundary
// and authorization do not.
export const CreateMenuTrigger = ({
  onCreateAgent,
  onCreateChannel,
  onCreateMessage,
  onCreateProject,
  onCreateTicket,
}: CreateMenuTriggerProps) => {
  const { t } = useTranslation('shell')
  const buttonRef = useRef<HTMLButtonElement>(null)
  const { close, isOpen, toggle } = useTransientMenu()
  const [tooltipOpen, setTooltipOpen] = useState(false)

  const showTooltip = () => {
    if (!isOpen) setTooltipOpen(true)
  }

  const toggleMenu = () => {
    setTooltipOpen(false)
    toggle()
  }

  return (
    <>
      <button
        aria-describedby={tooltipOpen ? 'create-menu-tooltip' : undefined}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={t('create.new')}
        className={[
          'admin-rail-create-trigger',
          isOpen ? 'is-open' : '',
        ].join(' ')}
        onBlur={() => setTooltipOpen(false)}
        onClick={toggleMenu}
        onFocus={showTooltip}
        onMouseEnter={showTooltip}
        onMouseLeave={() => setTooltipOpen(false)}
        ref={buttonRef}
        type="button"
      >
        <Icon name="plus" size="md" />
      </button>
      <CreateMenuPopover
        anchorRef={buttonRef}
        onClose={close}
        onCreateAgent={onCreateAgent}
        onCreateChannel={onCreateChannel}
        onCreateMessage={onCreateMessage}
        onCreateProject={onCreateProject}
        onCreateTicket={onCreateTicket}
        open={isOpen}
      />
      <RailTooltip
        anchorRef={buttonRef}
        description={t('create.tooltipDescription')}
        id="create-menu-tooltip"
        open={tooltipOpen}
        title={t('create.new')}
      />
    </>
  )
}
