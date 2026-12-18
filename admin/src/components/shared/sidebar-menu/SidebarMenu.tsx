import { useMenuCatalogue } from '../interface/useMenuCatalogue'
import { MenuGroup } from '../../../lib/interface/catalogue.generated'
import { bindMenuEntry, type MenuControl } from '../interface/menu-entry'
import { ScreenSlots } from '../interface/ScreenSlots'
import { useTranslation } from 'react-i18next'
import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useImperativeHandle,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'

import { useScrollMemory } from '../../../hooks/useScrollMemory'
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar'
import { isReactNativeWebView } from '../../../lib/native-shell'
import { usePrewarm } from '../../../navigation/prewarm'
import { Icon } from '../../primitives/icons'
import { SidebarMenuContext, type SidebarMenuContextValue } from './context'
import {
  groupExpansionId,
  sidebarActionToControlItem,
  type SidebarMenuExpansionController,
  type SidebarMenuGroup,
  type SidebarMenuHandle,
  type SidebarMenuModel,
} from './model'
import { SidebarMenuCollapse } from './SidebarMenuCollapse'
import { preloadSidebarMenuReorder, SidebarMenuChildrenView } from './SidebarMenuList'
import { useContextAction } from '../../overlays/useContextAction'
import { SidebarRowMenu } from './SidebarRowMenu'

type SidebarMenuProps = {
  expansion: SidebarMenuExpansionController
  model: SidebarMenuModel
}

// The list the default theme paints as chrome is found by this exact class
// list (`aside[class~='bg-[color:var(--sb)]']` in styles.css), and focus mode
// is scoped against it, so it is written once and not composed.
const ASIDE = 'flex h-full w-full flex-col overflow-hidden border-r border-[color:var(--sep)] bg-[color:var(--sb)]'

const Frame = ({ children, model }: { children: ReactNode; model: SidebarMenuModel }) => {
  const touch = isReactNativeWebView() ? 'touch-sidebar' : ''
  if (model.frame === 'pane') {
    return (
      <div className={['sidebar-tree-panel knowledge-sidebar-tree-panel sidebar-menu-pane', touch].join(' ').trim()}>
        {children}
      </div>
    )
  }
  // The native creation control reads its colours off the Channels list by
  // this name (`NATIVE_LIST_SURFACE_SELECTOR`).
  const surface = model.id === 'channels' ? 'admin-sidebar-nav' : ''
  return <aside className={[surface, ASIDE, touch].filter(Boolean).join(' ')}>{children}</aside>
}

const Header = ({
  expanded,
  group,
  listId,
  onToggle,
}: {
  expanded: boolean
  group: SidebarMenuGroup
  listId: string
  onToggle: () => void
}) => {
  const header = group.header
  const contextAction = useContextAction(header?.label ?? '', header?.contextAction)
  if (!header) return null
  const collapsible = header.collapsible !== false
  const unread = expanded ? undefined : header.unreadWhenCollapsed
  const chevron = <Icon className="sidebar-menu-chevron" name="chevronDown" size="xs" />
  const controls: MenuControl[] = []
  if (collapsible) controls.push({ role: 'disclosure', label: header.label, selector: '.sidebar-menu-header-press' })
  if (header.menu) controls.push({
    role: 'menu',
    label: header.menu.label,
    selector: '[data-menu-part="menu"]',
    items: header.menu.items.map(sidebarActionToControlItem),
  })
  else if (header.action) controls.push({
    role: 'action',
    label: header.action.label,
    icon: header.action.icon,
    danger: header.action.tone === 'danger' ? true : undefined,
    selector: '[data-menu-part="action"]',
    disabled: header.action.disabled,
    onPress: header.action.onPress,
  })
  const contextItems = [
    ...(header.contextAction && !header.menu?.items.some((item) => item.id === header.contextAction?.id)
      ? [sidebarActionToControlItem(header.contextAction)]
      : []),
    ...(header.menu?.items.map(sidebarActionToControlItem) ?? []),
  ]
  const title = (
    <>
      {header.icon ? <Icon className="sidebar-menu-header-icon" name={header.icon} size="sm" /> : null}
      <span className="sidebar-menu-header-label" data-menu-part="label">{header.label}</span>
      {header.count ? (
        <span className="sidebar-menu-count sidebar-menu-header-count" data-menu-part="count" title={header.count.label}>
          <span aria-hidden="true">{header.count.text}</span>
          <span className="sr-only">{header.count.label}</span>
        </span>
      ) : null}
      {unread ? (
        <span className="sidebar-menu-unread sidebar-unread-count sidebar-menu-header-unread" data-menu-part="unread">
          <span aria-hidden="true">{unread.text}</span>
          <span className="sr-only">{unread.label}</span>
        </span>
      ) : null}
    </>
  )
  return (
    <div
      className="sidebar-menu-header"
      ref={bindMenuEntry({ kind: 'header', depth: 0, title: header.label, icon: header.icon,
        count: header.count?.text, countLabel: header.count?.label, unread: unread?.text,
        unreadLabel: unread?.label, expanded: collapsible ? expanded : undefined }, controls,
      contextItems.length ? contextItems : undefined)}
      data-menu-depth={0}
      data-menu-expanded={collapsible ? String(expanded) : undefined}
      data-menu-item="header"
      data-menu-label={header.label}
    >
      {collapsible ? (
        <button
          {...contextAction.gestures}
          aria-controls={listId}
          aria-expanded={expanded}
          className="sidebar-menu-header-press"
          onClick={onToggle}
          type="button"
        >
          {header.icon ? null : chevron}
          {title}
          {header.icon ? chevron : null}
        </button>
      ) : (
        <h2 className="sidebar-menu-header-press" data-static="true">{title}</h2>
      )}
      {contextAction.menu}
      {header.menu ? (
        <SidebarRowMenu icon="plus" items={header.menu.items} label={header.menu.label} rowId={`header:${group.id}`} />
      ) : header.action ? (
        <button
          aria-label={header.action.label}
          className="sidebar-menu-control"
          data-menu-part="action"
          disabled={header.action.disabled}
          onClick={() => header.action?.onPress()}
          title={header.action.label}
          type="button"
        >
          <Icon name={header.action.icon} size="sm" />
        </button>
      ) : null}
    </div>
  )
}

/**
 * The one sidebar menu. A surface hands it a model — what the menu holds —
 * and a controller that says what is open; this draws it, in the Channels
 * menu's spacing and type, the same way for every surface.
 *
 * The scroller keeps the names the native shells and the phone navigation
 * layer find it by: `.admin-sidebar-scroll` and `data-phone-root-scroll`,
 * once each.
 */
export const SidebarMenu = forwardRef<SidebarMenuHandle, SidebarMenuProps>(
  ({ expansion, model }, ref) => {
    const prewarm = usePrewarm()
    const { t } = useTranslation('shell')
    const { pathname } = useLocation()
    const scroll = useScrollMemory(model.scrollKey)
    const root = useRef<HTMLDivElement | null>(null)
    const nav = useRef<HTMLElement | null>(null)
    const scrollRef = scroll.ref
    const attach = useCallback((element: HTMLDivElement | null) => {
      root.current = element
      scrollRef(element)
    }, [scrollRef])
    useMenuCatalogue(root, nav, model.id, model.label)
    const scrollbar = useTransientScrollbar(`${model.id}:${pathname}`)
    const [openMenuRowId, setOpenMenuRowId] = useState<string | null>(null)

    useImperativeHandle(ref, () => ({ closeMenus: () => setOpenMenuRowId(null) }), [])
    // A row's menu belongs to the page it was opened on.
    useEffect(() => { setOpenMenuRowId(null) }, [pathname])
    useEffect(preloadSidebarMenuReorder, [])

    const touch = isReactNativeWebView()
    const context = useMemo<SidebarMenuContextValue>(
      () => ({ expansion, menuId: model.id, menuLabel: model.label, openMenuRowId, prewarm,
        setOpenMenuRowId, touch, unreadLabel: (count) => t('sidebar.unreadCount', { count }) }),
      [expansion, model.id, model.label, openMenuRowId, prewarm, t, touch],
    )

    return (
      <Frame model={model}>
        <SidebarMenuContext.Provider value={context}>
          <div
            className="sidebar-menu admin-sidebar-scroll"
            data-phone-root-scroll
            data-sidebar-menu={model.id}
            data-scrollbar-visible={scrollbar.visible}
            onKeyDown={scrollbar.reveal}
            onPointerDown={scrollbar.reveal}
            onPointerMove={scrollbar.reveal}
            onScroll={() => { scroll.onScroll(); scrollbar.reveal() }}
            onWheel={scrollbar.reveal}
            ref={attach}
          >
            <nav aria-label={model.label} ref={nav}>
              {model.groups.map((group) => {
                const expansionId = groupExpansionId(group.id)
                const listId = group.domId ?? `sidebar-menu-${model.id}-${group.id}`
                const collapsible = Boolean(group.header) && group.header?.collapsible !== false
                const expanded = !collapsible
                  || expansion.isExpanded(expansionId, group.header?.startsCollapsed !== true)
                return (
                  <SidebarMenuContext.Provider
                    key={group.id}
                    value={{ ...context, starActionsInMenu: group.starActions === 'menu' }}
                  >
                    <section
                      className="sidebar-menu-group"
                      data-nessie-private={group.privateContent ? "session-list" : undefined}
                      data-headed={group.header ? 'true' : undefined}
                      data-separated={group.separated ? 'true' : undefined}
                    >
                      <ScreenSlots layout={MenuGroup}>{{
                        header: (
                          <Header
                            expanded={expanded}
                            group={group}
                            listId={listId}
                            onToggle={() => expansion.toggle(expansionId, expanded)}
                          />
                        ),
                        items: (
                          <SidebarMenuCollapse open={expanded}>
                            {expanded ? (
                              <SidebarMenuChildrenView
                                id={listId}
                                level={0}
                                sectioned={Boolean(group.header)}
                                state={group.items}
                              />
                            ) : null}
                          </SidebarMenuCollapse>
                        ),
                      }}</ScreenSlots>
                    </section>
                  </SidebarMenuContext.Provider>
                )
              })}
            </nav>
          </div>
        </SidebarMenuContext.Provider>
      </Frame>
    )
  },
)

SidebarMenu.displayName = 'SidebarMenu'
