import type { ScreenBarItem } from '@nessie/screen-bar'
import { Icon } from '../primitives/icons'
import { appDocumentPath } from '../../lib/team-path'
import type { ScreenBarHandlers } from '../../navigation/screen-bar'
import type { HeaderPresentation, HeaderRenderItem } from './page-header-render-types'
import { FocusModeButton } from './FocusModeButton'
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from './PageHeaderActionMenu'
import { titleInputFrame, titleInputHandlers, type PageHeaderTitleInput } from './page-header-title-input'
import { SectionLabel } from '../primitives/SectionLabel'
import { Switch } from '../primitives/Switch'
import { useShellState } from '../../providers/ShellStateContext'
import { PhoneBackButton } from '../../navigation/PhoneBackButton'
import { RenameableTitle, type TitleRename } from './RenameableTitle'
import {
  MORE_ACTION_ID,
  useResponsivePageHeaderOverflow,
} from './useResponsivePageHeaderOverflow'
import type {
  PageHeaderCustomAction,
} from './page-header-action-types'

export type {
  PageHeaderAction,
  PageHeaderButtonAction,
  PageHeaderCustomAction,
  PageHeaderLinkAction,
  PageHeaderMenuAction,
  PageHeaderMenuButtonItem,
  PageHeaderMenuItem,
  PageHeaderMenuLinkItem,
  PageHeaderMenuNoteItem,
  PageHeaderMenuSeparatorItem,
  PageHeaderToggleAction,
} from './page-header-action-types'

export type ResponsivePageHeaderProps = {
  className?: string
  items: ScreenBarItem[]
  handlers: ScreenBarHandlers
  customActions?: PageHeaderCustomAction[]
  presentation?: Record<string, HeaderPresentation>
  teamLeading?: boolean
  actionBar?: boolean
  actionBarLabel?: string
  // Rendered inside the header block, under the title row: `ScreenHeader`'s
  // subtitle and tabs slots. One bordered block, never a second header.
  below?: ReactNode
  eyebrow?: string
  // The title's heading level. `h1` is the screen's own title — the one the
  // settle focuses (docs/navigation/overview.md §12) — and `h2` is for the panes and
  // panels that sit *inside* a screen, which keep the same look.
  heading?: 'h1' | 'h2'
  leading?: ReactNode
  onBack?: () => void
  title: string
  titleAside?: ReactNode
  titleId?: string
  wrapTitle?: boolean
  titleInput?: PageHeaderTitleInput
  /** The title is the thing's own name and is renamed where it stands. */
  titleRename?: TitleRename
  titleTone?: 'page' | 'section'
}

const moreAction = { compact: true, id: MORE_ACTION_ID, label: 'More', primary: false,
  selected: false, disabled: false, tone: null }

const actionIcon = (action: HeaderRenderItem) => action.icon ? <Icon filled={action.selected && action.icon === 'star'} name={action.icon} size="sm" /> : null

// The action's role, not its colours. Which fill a role wears — and what a
// theme does to it — belongs to `.admin-page-action*` in `styles.css`, where
// the hover and focus treatment already lives; utilities that stayed here own
// the box (height, width, gap, padding) and nothing about how it reads. Spelt
// as colours at this call site, a hover rule in the stylesheet had nothing to
// attach to, which is how the header's hover became a no-op the moment the
// resting state gained a fill of its own.
const actionClassName = (action: HeaderRenderItem | typeof moreAction, open: boolean): string => {
  const role = action.primary
    ? 'admin-page-action-primary'
    : action.selected
      ? 'admin-page-action-selected'
      : 'admin-page-action-secondary'
  return [
    // The header has room for the action height the pointer asks for — compact
    // under a cursor, a 44px target under a finger (the tokens in styles.css).
    // The overflow controller measures these controls, so narrow headers still
    // offer every action through More. The font-size lives on
    // `.admin-page-action` in the stylesheet: the unlayered button reset beats
    // a `text-*` utility here.
    'admin-page-action inline-flex h-[var(--page-header-action-height)] items-center justify-center transition-colors',
    action.compact ? 'w-[var(--page-header-action-height)] px-0' : 'gap-1.5 px-2.5',
    role,
    action.tone === 'danger' ? 'page-header-action-danger' : '',
    open ? 'admin-page-action-open' : '',
    action.disabled ? 'cursor-not-allowed opacity-50' : '',
  ].join(' ')
}

// A toggle is read, not clicked: it keeps the action row's height and type
// scale but drops the button box, so it reads as a labelled switch rather than
// one more control competing with the page's real actions.
const toggleClassName = (action: HeaderRenderItem): string => [
  'admin-page-toggle inline-flex h-[var(--page-header-toggle-height)] items-center gap-2 px-1 text-xs font-medium',
  'whitespace-nowrap text-[color:var(--tx2)]',
  action.disabled ? 'cursor-not-allowed opacity-50' : '',
].join(' ')

const actionStyle = (action: HeaderRenderItem): CSSProperties | undefined =>
  action.fixedWidth ? { width: action.fixedWidth, flexShrink: 0 } : undefined

// A shared header for dense admin surfaces. It measures the actual controls at
// runtime, so the same action declarations remain usable in a wide team,
// a narrow project tab, and a tablet WebView without brittle viewport rules.
export const ResponsivePageHeader = ({
  className,
  items = [],
  handlers = {},
  customActions = [],
  presentation = {},
  teamLeading = false,
  actionBar = false,
  actionBarLabel = 'Page actions',
  below,
  eyebrow,
  heading = 'h1',
  leading,
  onBack,
  title,
  titleAside,
  titleId,
  titleInput,
  titleRename,
  wrapTitle = false,
  titleTone = 'page',
}: ResponsivePageHeaderProps) => {
  const { t } = useTranslation('common')
  const shell = useShellState()
  const actions: HeaderRenderItem[] = [...items, ...customActions]
    .map((item) => ({ ...item, ...presentation[item.id] }))
    .sort((a, b) => Number(Boolean(a.trailing)) - Number(Boolean(b.trailing))
      || (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
  const {
    actionMeasureRefs,
    anchorRefFor,
    closeMenu,
    headerRef,
    leadingMeasureRef,
    measurementRef,
    menuIdPrefix,
    moreMeasureRef,
    openMenu,
    overflowActions,
    selectMenuItem,
    toggleMenu,
    triggerRefs,
    visibleActions,
  } = useResponsivePageHeaderOverflow({
    actions,
    minimumLeadingWidth: actionBar ? 0 : undefined,
    onBack,
    handlers,
  })
  const overflowAlerts = overflowActions.find(action => action.id === 'alerts' && 'badge' in action)
  const alertCount = overflowAlerts && 'badge' in overflowAlerts ? (overflowAlerts.badge ?? 0) : 0
  const moreLabel = alertCount <= 0 ? t('header.moreActions') : `${t('header.moreActions')}, ${alertCount}`
  const moreGlyph = <span className="relative inline-flex">
    <Icon name="ellipsis" size="sm" />
    {alertCount > 0 ? (
      <span className="absolute -right-2 -top-2 rounded-full bg-[color:var(--danger-soft)] px-1 text-[10px] font-bold text-[color:var(--danger-text)]">
        {alertCount}
      </span>
    ) : null}
  </span>
  const renderAction = (action: HeaderRenderItem, measuring = false): ReactNode => {
    if (action.kind === 'link') {
      const linkLabel = action.accessibilityLabel || action.label || (action.icon === 'ellipsis' ? t('header.moreActions') : '')
      return (
        <a
          aria-label={action.accessibilityLabel || (action.compact ? linkLabel || undefined : undefined)}
          className={actionClassName(action, false)}
          data-page-header-action={action.id}
          href={appDocumentPath(action.href)}
          rel={action.external ? 'noopener' : undefined}
          style={actionStyle(action)}
          tabIndex={measuring ? -1 : undefined}
          target={action.external ? '_blank' : undefined}
          aria-disabled={action.disabled}
          onClick={(event) => {
            if (action.disabled || (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)) {
              event.preventDefault()
              if (!measuring) selectMenuItem(action.id)
            }
          }}
          title={linkLabel || undefined}
        >
          {actionIcon(action)}
          {action.compact ? null : <span>{action.label}</span>}
          {'badge' in action && action.badge !== null && action.badge > 0 ? <span className="text-[10px] font-bold">{action.badge}</span> : null}
        </a>
      )
    }
    if (action.kind === 'custom') {
      return (
        <span className="inline-flex items-center" data-page-header-action={action.id} style={actionStyle(action)}>
          {action.render(measuring)}
        </span>
      )
    }
    if (action.kind === 'toggle') {
      return (
        <span className={toggleClassName(action)} style={actionStyle(action)} title={('accessibilityLabel' in action ? action.accessibilityLabel : null) ?? action.label}>
          <span>{action.label}</span>
          {/* The switch's name stays the label whichever way it is thrown —
              `aria-checked` is what says on or off, so a name that flipped
              with the state would announce the filter twice and never the
              same way. */}
          <Switch
            checked={action.checked}
            disabled={action.disabled}
            label={action.label}
            onChange={measuring ? () => undefined : () => selectMenuItem(action.id)}
          />
        </span>
      )
    }
    if (action.kind === 'account') return (
      <span aria-disabled={action.disabled} className={action.disabled ? 'pointer-events-none opacity-50' : undefined}
        data-page-header-action={action.id} inert={action.disabled}
        ref={(element) => { if (!measuring) actionMeasureRefs.current[action.id] = element }}>
        {measuring ? null : shell?.controls.account}
      </span>
    )
    if (action.kind === 'focus') return <FocusModeButton checked={action.checked} disabled={action.disabled} label={action.label} onClick={measuring ? undefined : () => selectMenuItem(action.id)} />
    const isMenu = action.kind === 'menu'
    const isOpen = !measuring && openMenu === action.id
    const menuId = `${menuIdPrefix}-${action.id}`
    const buttonLabel = action.accessibilityLabel || action.label || (action.icon === 'ellipsis' ? t('header.moreActions') : '')
    return (
      <button
        aria-controls={isMenu ? menuId : action.dialogPopup?.open ? action.dialogPopup.id : undefined}
        aria-expanded={isMenu ? isOpen : action.dialogPopup?.open}
        aria-haspopup={isMenu ? 'menu' : action.dialogPopup ? 'dialog' : undefined}
        aria-label={action.accessibilityLabel || (action.compact ? buttonLabel || undefined : undefined)}
        aria-pressed={isMenu || action.dialogPopup ? undefined : action.selected}
        className={actionClassName(action, isOpen)}
        // The screen's own actions, marked so a test can tell them from the
        // header chrome beside them — the overflow trigger and the account
        // menu are not actions and must not be counted as ones the native bar
        // dropped.
        data-page-header-action={action.id}
        disabled={action.disabled}
        onClick={
          measuring
            ? undefined
            : isMenu
              ? () => toggleMenu(action.id)
              : () => selectMenuItem(action.id)
        }
        ref={(element) => {
          if (!measuring) {
            triggerRefs.current[action.id] = element
            if (action.buttonRef) action.buttonRef.current = element
          }
        }}
        style={actionStyle(action)}
        tabIndex={measuring ? -1 : undefined}
        title={buttonLabel || undefined}
        type="button"
      >
        {actionIcon(action)}
        {action.compact ? null : <span>{action.label}</span>}
          {'badge' in action && action.badge !== null && action.badge > 0 ? <span className="text-[10px] font-bold">{action.badge}</span> : null}
        {isMenu && !action.compact ? (
          <Icon name="chevronDown" size="xs" />
        ) : null}
      </button>
    )
  }

  const Heading = heading

  if (actionBar) {
    return (
      <div
        className="knowledge-floating-action-bar"
        ref={(element) => { headerRef.current = element }}
      >
        <div aria-label={actionBarLabel} className="frosted-menu-panel knowledge-floating-action-bar-inner" data-testid="knowledge-detail-action-bar" role="toolbar">
        {visibleActions.map((action) => (
          <div className="relative" key={action.id} style={action.trailing ? { order: 1 } : undefined}>
            {renderAction(action)}
            {action.kind === 'menu' ? (
              <PageHeaderActionMenu
                anchorRef={anchorRefFor(action.id)}
                id={`${menuIdPrefix}-${action.id}`}
                label={action.label}
                onClose={() => closeMenu(false)}
                open={openMenu === action.id}
                placement="top-end"
                actions={[action]}
                onSelect={selectMenuItem}
              />
            ) : null}
          </div>
        ))}
        {overflowActions.length > 0 ? (
          <div className="relative">
            <button
              aria-controls={`${menuIdPrefix}-${MORE_ACTION_ID}`}
              aria-expanded={openMenu === MORE_ACTION_ID}
              aria-haspopup="menu"
              aria-label={moreLabel}
              className={actionClassName(moreAction, openMenu === MORE_ACTION_ID)}
              onClick={() => toggleMenu(MORE_ACTION_ID)}
              ref={(element) => { triggerRefs.current[MORE_ACTION_ID] = element }}
              title={t('header.moreActions')}
              type="button"
            >{moreGlyph}</button>
            <PageHeaderActionMenu
              anchorRef={anchorRefFor(MORE_ACTION_ID)}
              id={`${menuIdPrefix}-${MORE_ACTION_ID}`}
              label={t('header.moreActions')}
              onClose={() => closeMenu(false)}
              open={openMenu === MORE_ACTION_ID}
              placement="top-end"
              actions={overflowActions}
              onSelect={selectMenuItem}
            />
          </div>
        ) : null}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden" inert>
          <div aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 flex w-max items-center gap-2 whitespace-nowrap" ref={measurementRef}>
            {actions.map((action) => (
              <div key={action.id} ref={(element) => { if (action.kind !== 'account') actionMeasureRefs.current[action.id] = element }}>
                {renderAction(action, true)}
              </div>
            ))}
            <div ref={moreMeasureRef}><span aria-hidden="true" className={actionClassName(moreAction, false)}>{moreGlyph}</span></div>
          </div>
        </div>
        </div>
      </div>
    )
  }

  return (
    // One block: the fixed-height title row, then whatever the screen renders
    // beneath it (subtitle, tab row). The border closes the whole block, so a
    // subtitle is inside the header rather than a second bar under it.
    <header
      className={['relative flex flex-shrink-0 flex-col border-b border-[color:var(--sep)]', className ?? ''].filter(Boolean).join(' ')}
      ref={headerRef}
    >
      <div className={[
        'page-header-row flex min-h-[var(--page-header-height)] flex-shrink-0 items-center gap-[var(--page-header-gap)] px-[var(--page-gutter)]',
        wrapTitle ? 'h-auto py-2' : 'h-[var(--page-header-height)]',
      ].join(' ')}>
        <div className="flex min-w-0 flex-1 items-center gap-[var(--page-header-gap)]">
          {leading || onBack ? (
            <div className="page-header-leading flex flex-shrink-0 items-center gap-[var(--page-header-gap)]">
              {leading}
              {onBack ? (
                <PhoneBackButton label={t('header.backFrom', { title })} onBack={onBack} />
              ) : null}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <div className={teamLeading ? 'sr-only' : titleAside ? 'min-w-0 flex-1 md:flex-none' : 'min-w-0 flex-1'}>
              {eyebrow ? (
                <div className="page-header-eyebrow truncate text-[10px] font-semibold uppercase tracking-[0.2em] text-[color:var(--tx3)]">
                  {eyebrow}
                </div>
              ) : null}
              {titleInput ? (
                <input
                  aria-label={titleInput.ariaLabel}
                  className={[
                    'w-full bg-transparent text-[length:var(--page-header-title-font-size)] font-semibold',
                    'text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]',
                    titleInputFrame(titleInput),
                  ].join(' ')}
                  {...titleInputHandlers(titleInput)}
                  onChange={(event) => titleInput.onChange(event.target.value)}
                  placeholder={titleInput.placeholder}
                  value={titleInput.value}
                />
              ) : titleRename && !teamLeading ? (
                <RenameableTitle
                  as={heading}
                  className="truncate text-[length:var(--page-header-title-font-size)] font-bold text-[color:var(--tx)]"
                  id={titleId}
                  inputClassName="text-[length:var(--page-header-title-font-size)] font-bold"
                  name={title}
                  rename={titleRename}
                />
              ) : titleTone === 'section' ? (
                <SectionLabel as="h2" className="truncate">
                  {title}
                </SectionLabel>
              ) : (
                <Heading className={teamLeading ? 'sr-only'
                  : `${wrapTitle ? 'min-w-0 whitespace-normal break-words' : 'truncate'} text-[length:var(--page-header-title-font-size)] font-bold text-[color:var(--tx)]`} id={titleId}>
                  {title}
                </Heading>
              )}
            </div>
            {titleAside ? <div className="hidden min-w-0 flex-1 md:block">{titleAside}</div> : null}
          </div>
        </div>

        {actions.length > 0 ? (
          <div className="flex flex-shrink-0 items-center gap-2">
            {visibleActions.map((action) => (
              <div className="relative" key={action.id} style={action.trailing ? { order: 1 } : undefined}>
                {renderAction(action)}
                {action.kind === 'menu' ? (
                  <PageHeaderActionMenu
                    anchorRef={anchorRefFor(action.id)}
                    id={`${menuIdPrefix}-${action.id}`}
                    label={action.label}
                    onClose={() => closeMenu(false)}
                    open={openMenu === action.id}
                    placement="bottom-end"
                    actions={[action]}
                    onSelect={selectMenuItem}
                  />
                ) : null}
              </div>
            ))}
            {overflowActions.length > 0 ? (
              <div className="relative">
                <button
                  aria-controls={`${menuIdPrefix}-${MORE_ACTION_ID}`}
                  aria-expanded={openMenu === MORE_ACTION_ID}
                  aria-haspopup="menu"
                  aria-label={moreLabel}
                  className={actionClassName(moreAction, openMenu === MORE_ACTION_ID)}
                  onClick={() => toggleMenu(MORE_ACTION_ID)}
                  ref={(element) => { triggerRefs.current[MORE_ACTION_ID] = element }}
                  title={t('header.moreActions')}
                  type="button"
                >
                  {moreGlyph}
                </button>
                <PageHeaderActionMenu
                  anchorRef={anchorRefFor(MORE_ACTION_ID)}
                  id={`${menuIdPrefix}-${MORE_ACTION_ID}`}
                  label={t('header.moreActions')}
                  onClose={() => closeMenu(false)}
                  open={openMenu === MORE_ACTION_ID}
                  placement="bottom-end"
                  actions={overflowActions}
                  onSelect={selectMenuItem}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {titleAside ? (
        <div className="min-w-0 px-[var(--page-gutter)] pb-2 md:hidden">{titleAside}</div>
      ) : null}
      {below ? <div className="page-header-below min-w-0 px-[var(--page-gutter)] pb-2">{below}</div> : null}

      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden" inert>
        <div
          aria-hidden="true"
          className="pointer-events-none invisible absolute left-0 top-0 flex w-max items-center gap-2 whitespace-nowrap"
          ref={measurementRef}
        >
          {/* Mirrors the visible leading lane (leading + Back with the same
              gap rhythm) so the reserve below is the measured intrinsic
              width of what actually rendered — including the case where a
              conditional doorway rendered nothing at all. */}
          <div className="flex items-center gap-[var(--page-header-gap)]" ref={leadingMeasureRef}>
            {leading}
            {onBack ? (
              <PhoneBackButton label={t('header.backFrom', { title })} onBack={onBack} />
            ) : null}
          </div>
          {actions.map((action) => (
            <div key={action.id} ref={(element) => { if (action.kind !== 'account') actionMeasureRefs.current[action.id] = element }}>
              {renderAction(action, true)}
            </div>
          ))}
          <div ref={moreMeasureRef}>
            <span aria-hidden="true" className={actionClassName(moreAction, false)}>
              <Icon name="ellipsis" size="sm" />
            </span>
          </div>
        </div>
      </div>
    </header>
  )
}
