import type { HTMLAttributes, MouseEvent, ReactNode } from 'react'

import type { MenuAccessory } from '../../../lib/interface/catalogue.generated'
import type { IconName } from '../../primitives/icons'
import type { MenuControlItem } from '../interface/menu-entry'

/**
 * What a surface hands the sidebar menu: what its menu holds, never how a row
 * is drawn. Spacing, type, controls and the DOM are the component's alone, so
 * two menus given the same kind of row cannot draw it two ways.
 * The rules are in docs/plans/2026-09-28-sidebar-menu-component.md.
 */

export type SidebarMenuId =
  | 'channels' | 'projects' | 'dev' | 'admin' | 'settings' | 'finance' | 'clients' | 'documents'

export type SidebarMenuAction = {
  disabled?: boolean
  icon: IconName
  id: string
  items?: SidebarMenuAction[]
  label: string
  onPress: () => void
  tone?: 'default' | 'danger'
}

export const sidebarActionToControlItem = (action: SidebarMenuAction): MenuControlItem => ({
  id: action.id,
  label: action.label,
  icon: action.icon,
  danger: action.tone === 'danger' ? true : undefined,
  disabled: action.disabled,
  onPress: action.onPress,
  items: action.items?.map(sidebarActionToControlItem),
})

export type SidebarMenuCount = {
  /** What assistive technology reads: "3 open". */
  label: string
  /** What is drawn: "3", or "3+" while more may be behind it. */
  text: string
}

export type SidebarMenuChildren =
  | {
    items: SidebarMenuItem[]
    /** A movable subset; headings and fixed destinations keep their positions. */
    reorder?: SidebarMenuReorder
    /**
     * The rest of a list cut short, one press away: it loads more of the same
     * list in place. `busy` while that is on its way, when a press does
     * nothing. `ariaLabel` names the list where the label alone would not, for
     * a menu with several ("Load more conversations with CTO").
     */
    more?: {
      ariaLabel?: string
      busy?: boolean
      label: string
      onPress: () => void
      testId?: string
    }
    status: 'ready'
  }
  | { items?: SidebarMenuItem[]; label: string; status: 'loading' }
  | { items?: SidebarMenuItem[]; message: string; onRetry: () => void; retryLabel: string; status: 'error' }

export type SidebarMenuReorder = {
  ids: string[]
  onReorder: (ids: string[]) => void
  handleLabel: (label: string) => string
  moveLabels?: { up: string; down: string }
  instructions: string
  announcement: (label: string, position: number, count: number) => string
  cancelled: (label: string) => string
}

/**
 * Children that load later. The adapter is a component in the surface's own
 * folder: it calls its hooks, maps what they return to `SidebarMenuChildren`
 * and hands that to `children`. It draws nothing itself, and it is mounted
 * only while its row is open, so opening the row is what fetches.
 */
export type SidebarBranchAdapter<Params> = (props: {
  children: (state: SidebarMenuChildren) => ReactNode
  params: Params
}) => ReactNode

export type SidebarMenuBranch = {
  adapter: SidebarBranchAdapter<unknown>
  params: unknown
}

/** A branch, with its adapter's own parameter type checked where it is made. */
export const sidebarBranch = <Params>(
  adapter: SidebarBranchAdapter<Params>,
  params: Params,
): SidebarMenuBranch => ({ adapter: adapter as SidebarBranchAdapter<unknown>, params })

export const isSidebarBranch = (
  children: SidebarMenuChildren | SidebarMenuBranch,
): children is SidebarMenuBranch => 'adapter' in children

/** Having children does not mean having a chevron. */
export type SidebarMenuExpansion =
  /**
   * A chevron button; the reader decides, and the surface's store remembers.
   * `id` names what is remembered where that is not the row — an agent's
   * conversations are open or closed wherever the agent is listed.
   */
  | {
    id?: string
    labels: { collapse: string; expand: string }
    mode: 'toggle'
    startsExpanded?: boolean
  }
  /** Always shown, no chevron: a starred project's channels. */
  | { mode: 'open' }
  /**
   * The surface decides — by route, by selection. A chevron is drawn only
   * when `onToggle` says what pressing it does.
   */
  | {
    expanded: boolean
    labels?: { collapse: string; expand: string }
    mode: 'controlled'
    onToggle?: () => void
  }

export type SidebarMenuRow = {
  /** Semantic labels and marks for a renderer that cannot draw the React accessories. */
  accessories?: MenuAccessory[]
  contextAction?: SidebarMenuAction
  /** Inline, at the row's end: a project's New board. */
  actions?: SidebarMenuAction[]
  /** What the row is called where its label alone does not say. */
  ariaLabel?: string
  /** An alert behind the row, in the danger colour. */
  badge?: { count: number; label?: string; testId?: string }
  children?: SidebarMenuChildren | SidebarMenuBranch
  /**
   * The id of the element holding the row's children, where something outside
   * the menu already finds it by one (`sidebar-project-<id>-channels`).
   */
  childrenDomId?: string
  /** A plain tally of what the row opens, in the quiet colour. */
  count?: SidebarMenuCount
  /**
   * What something outside the menu finds the row by, on the link or button
   * that is the row: a Documents row's `data-finder-row`.
   */
  data?: Record<`data-${string}`, string>
  disabled?: boolean
  /** A row that stands for a thing holding others: a project, a folder. */
  emphasis?: 'strong'
  /** Required with `children`. */
  expansion?: SidebarMenuExpansion
  /**
   * A context menu's gesture set (`useContextMenu`) on the row's press
   * control: right-click, Shift+F10 and a finger held on the row open the
   * host's own menu for it. Pair it with the `onOpen` form of `menu` so the
   * same menu also has a visible "⋯".
   */
  gestures?: HTMLAttributes<HTMLElement>
  /** After the label in the quiet colour: "you". */
  hint?: string
  /** After the label and its hint, in the label's line: a status emoji. */
  labelSuffix?: ReactNode
  id: string
  kind: 'row'
  label: string
  /**
   * Drawn in the label's place, for a name that shortens itself to fit or
   * carries a mark of its own. `label` is still the row's name.
   */
  labelNode?: ReactNode
  /** A picture, or the name of a mark. The component owns the box either way. */
  leading?: ReactNode | { icon: IconName }
  /**
   * The second line of a row whose `labelNode` draws one, for a list drawn by
   * the phone app, which gets no React.
   */
  plainHint?: string
  /**
   * The row's "⋯": a short list of its own, or — for a surface whose menu is
   * built elsewhere, the Finder's — a press that hands over the button to
   * anchor that menu on.
   */
  menu?:
    | { items: SidebarMenuAction[]; label: string }
    | { label: string; nativeItems?: SidebarMenuAction[]; onOpen: (button: HTMLElement) => void }
  /** Exactly one of `to` and `onSelect`. `to` draws a link, `onSelect` a button. */
  onSelect?: (event: MouseEvent<HTMLElement>) => void
  /** The path to warm on pointer down, touch start and focus. */
  prewarm?: string
  replace?: boolean
  selection?: 'current' | 'ancestor'
  star?: { label: string; onToggle: () => void; starred: boolean }
  testId?: string
  title?: string
  to?: string
  /**
   * `title`: a top-level page drawn as a section title — uppercase, with no
   * mark — where the row cannot be opened.
   */
  tone?: 'default' | 'quiet' | 'title'
  /** After everything else the row says about itself: a draft pill, a spinner. */
  trailing?: ReactNode
  unread?: number
}

/** False for a picture, which only React can draw. */
export const isNamedIcon = (leading: SidebarMenuRow['leading']): leading is { icon: IconName } =>
  typeof leading === 'object' && leading !== null && 'icon' in leading
  && typeof (leading as { icon: unknown }).icon === 'string'

/** A nested header that only opens and closes: an agent's Tickets, Documents. */
export type SidebarMenuFold = {
  /** Nest the rows visibly under this category, as Clients' Lifecycle does. */
  indentChildren?: boolean
  children: SidebarMenuChildren
  count?: SidebarMenuCount
  id: string
  kind: 'fold'
  label: string
  startsOpen?: boolean
  /** Rows of the fold that a closed one still shows, because they wait for the person. */
  staysWhenCollapsed?: SidebarMenuItem[]
  testId?: string
  /** Unread items hidden while the fold is closed. */
  unreadWhenCollapsed?: SidebarMenuCount
}

export type SidebarMenuItem =
  | SidebarMenuRow
  | SidebarMenuFold
  /** A label over the rows after it: Clients' Teams, Accounts. */
  | { id: string; kind: 'heading'; label: string }
  /** A sentence where rows would be, or beside them: empty, cut short, failed. */
  | {
    /** What can be done about it: try again. */
    action?: { label: string; onPress: () => void }
    id: string
    kind: 'note'
    text: string
    tone: 'quiet' | 'error'
  }
  /** An editor in a row's place: Documents' new folder. */
  | { id: string; kind: 'field'; render: () => ReactNode }

export type SidebarMenuGroup = {
  /**
   * The id of the element holding the group's rows, where something outside
   * the menu already finds it by one (`sidebar-nav-starred`).
   */
  domId?: string
  /** Absent: rows under no header (Threads, Documents' Latest). */
  header?: {
    action?: SidebarMenuAction
    /** False: a title — Your settings, Projects. */
    collapsible?: boolean
    contextAction?: SidebarMenuAction
    /** A plain tally of the group's rows, for a group that starts folded. */
    count?: SidebarMenuCount
    icon?: IconName
    label: string
    /**
     * The header's "+" opens a short menu instead of doing one thing:
     * Contacts' Add contacts / New list. One of `action` and `menu`.
     */
    menu?: { items: SidebarMenuAction[]; label: string }
    startsCollapsed?: boolean
    /** Unread items hidden while the group is collapsed. */
    unreadWhenCollapsed?: SidebarMenuCount
  }
  id: string
  items: SidebarMenuChildren
  /** Personal rows can stay visible without being included in the page-tool catalogue. */
  privateContent?: boolean
  /** A rule above the group: Admin's Full refresh. */
  separated?: boolean
  /** Starred already names the state; keep star actions in each row’s menu. */
  starActions?: 'menu'
}

export type SidebarMenuModel = {
  /** `pane`: the Documents tree, which stands inside its Finder pane. */
  frame: 'aside' | 'pane'
  groups: SidebarMenuGroup[]
  id: SidebarMenuId
  /** Names the `<nav>`. */
  label: string
  /** Remembers where the list was scrolled to across a section change. */
  scrollKey?: string
}

/**
 * What is open, asked of whoever remembers it. Each surface keeps the store
 * it has — its cookies, its route, its own rules for what opens on arrival —
 * and answers through this. Ids are a group's (`group:<id>`), a row's or a
 * fold's. `fallback` is how the thing starts when nothing is remembered of
 * it; `expanded` is how it stands at the press.
 */
export type SidebarMenuExpansionController = {
  isExpanded: (id: string, fallback: boolean) => boolean
  toggle: (id: string, expanded: boolean) => void
}

export const groupExpansionId = (groupId: string): string => `group:${groupId}`

/**
 * The controller of a menu in which nothing opens or closes by the reader's
 * hand: its title does not fold and its rows open by route, or always.
 */
export const nothingFolds: SidebarMenuExpansionController = {
  isExpanded: (_id, fallback) => fallback,
  toggle: () => undefined,
}

/** What the component offers a surface that holds a ref to it. */
export type SidebarMenuHandle = {
  /** Closes an open row menu: a dialog opening, a navigation. */
  closeMenus: () => void
}
