import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useLocalBackSnapshot } from '../../navigation/LocalBackContext'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useScreenBarLayer } from '../../navigation/ScreenBarLayer'
import { useScreenBar } from '../../navigation/useScreenBar'
import { ShellNoticeAnchor } from './ShellNoticeAnchor'
import { toPublishedBar, pageHeaderPresentation } from './screen-bar-actions'
import { PhoneBackButton } from '../../navigation/PhoneBackButton'
import { PhoneNavigationButton } from '../../navigation/PhoneNavigationButton'
import { useNativeScreenBar, useNavigationLayout } from '../../navigation/mobile-shell'
import { publishScreenTitle, retireScreenTitle } from '../../navigation/screen'
import { isPhoneTabRoot, getPhoneTabRootPath } from '../../navigation/phone-navigation'
import { useShellState } from '../../providers/ShellStateContext'
import { shellItemsForRoot } from '../../navigation/shell-items'
import { surfaceParent } from '../../navigation/surface-lookup'
import {
  ResponsivePageHeader,
  type PageHeaderAction,
  type PageHeaderCustomAction,
} from './ResponsivePageHeader'
import { titleInputFrame, titleInputHandlers, type PageHeaderTitleInput } from './page-header-title-input'
import { useAdminContentFrame } from './AdminContentFrame'
import { RenameableTitle, type TitleRename } from './RenameableTitle'
import { useHelpRailHeader } from './HelpRailHeaderContext'
import { useSiteAgentDrawer, useSiteAgentHelp, useSiteAgentRail } from '../../providers/site-agent-context'

// The one header every screen renders (docs/navigation/overview.md §9, plan §4.9).
//
// It replaced `AdminPageHeader`, `MobileSectionHeader` and the hand-rolled
// hero and 58px bars each page had grown, which disagreed on height, title
// size, doorway and heading level — five of them returned before any header
// at all, so a phone had no Back on a refused or loading screen.
//
// Three things are its job and nothing else's:
//
//   - **The leading lane.** On the single-column layout it is the shared Back
//     doorway (`PhoneNavigationButton`), which renders the one Back
//     resolver's answer — an open owner, the route's parent, or the menu at a
//     root. On a wide layout the shell keeps its pinned sidebar, so a Back
//     appears only where the page supplies one *and* the registry says the
//     screen has a parent to return to.
//   - **The `h1`.** Required, and the only `h1` on the screen: the settle
//     focuses it and the live region announces it (§12).
//   - **Publishing the screen.** The registry classifies a route but cannot
//     name it, so the rendered title is published to `navigation/screen.ts`,
//     where the shell turns it into `document.title` and the native shell's
//     `nessie:screen` message.
//
// `subtitle` and `tabs` are slots inside the one header block — the hero
// headers' description lines and a Tab host's `TabBar` row — never a second
// header beneath it. The measured leading/actions partition stays in
// `ResponsivePageHeader`, which this composes rather than forks.

export type ScreenHeaderProps = {
  actions?: PageHeaderAction[]
  active?: boolean
  role?: 'screen' | 'panel'
  below?: ReactNode
  titleAside?: ReactNode
  eyebrow?: string
  // Requests a visible Back on wide layouts. Ordinary screens dispatch through
  // the shared resolver; panels and explicit flow owners keep their callback.
  // Rendered on a wide layout only when the registry
  // says this screen has a parent — a root never grows one — unless the
  // screen is a Flow that returns to an address the registry cannot know
  // (`flowOwnsBack`), where it replaces the doorway on every layout.
  onBack?: () => void
  backLabel?: string
  flowOwnsBack?: boolean
  // Extra leading content beside the doorway: the agent avatar, an app icon.
  leading?: ReactNode
  // The two section pages whose wide layout renders the section's own list
  // chrome inline (Knowledge). The screen is still published — the tab title
  // and the native shell name it either way — but the bar paints only where
  // it is the screen's own chrome.
  singleLayoutOnly?: boolean
  /** A standalone window owns no section menu or route Back doorway. */
  hideNavigation?: boolean
  subtitle?: string
  subtitleContent?: ReactNode
  tabs?: ReactNode
  title: string
  titleId?: string
  /** The title is the thing's own name, renamed where it stands: press, type, Enter. */
  rename?: TitleRename
  wrapTitle?: boolean
  titleInput?: PageHeaderTitleInput
}

export const ScreenHeader = ({
  actions: suppliedActions,
  active = true,
  role = 'screen',
  below: pageBelow,
  titleAside,
  backLabel,
  eyebrow,
  flowOwnsBack = false,
  hideNavigation = false,
  leading,
  onBack,
  rename,
  singleLayoutOnly = false,
  subtitle,
  subtitleContent,
  tabs,
  title,
  titleId,
  titleInput,
  wrapTitle = false,
}: ScreenHeaderProps) => {
  const { t } = useTranslation('common')
  const siteAgent = useSiteAgentDrawer()
  const helpRail = useHelpRailHeader()
  const location = useLocation()
  const rail = useSiteAgentRail(location.pathname)
  const hasHelp = useSiteAgentHelp(location.pathname) || Boolean(helpRail)
  const toggleHelp = siteAgent?.enabled
    ? () => rail.open ? rail.close() : siteAgent.show(siteAgent.mode)
    : helpRail ? () => helpRail.open ? helpRail.close() : helpRail.show() : null
  const actions: PageHeaderAction[] | undefined = toggleHelp && role === 'screen'
    ? [...suppliedActions ?? [], { id: 'site-agent-help',
      label: t(siteAgent?.enabled ? 'siteAgent.chat' : 'helpRail.show'),
      icon: siteAgent?.enabled && !hasHelp ? 'message' : 'circleHelp',
      compact: true, trailing: true, priority: 0, onSelect: toggleHelp }]
    : suppliedActions
  const navigate = useOpenRoute()
  const shell = useShellState()
  const Heading = role === 'panel' ? 'h2' : 'h1'
  const layout = useNavigationLayout()
  const single = layout === 'single'
  const navigation = usePhoneNavigation()
  // Native phones draw the published chrome. Every browser renders these same items below.
  const nativeBar = useNativeScreenBar()
  const { layerKey: barLayerKey, back: stageBack, isStage } = useScreenBarLayer()
  // Subscribing re-runs the published Back when an owner registers or leaves,
  // exactly as the rendered doorway does.
  useLocalBackSnapshot()

  // Published under this header's own pathname: retained and seeded layers
  // stay mounted under their own location, so several headers publish at
  // once and the shell reads the one for the live route.
  const pathname = location.pathname
  const adminFrame = useAdminContentFrame()
  const ownsAdminDestination = adminFrame.owns(pathname)
  const adminHome = adminFrame.useHome(pathname)
  useEffect(() => {
    if (role !== 'screen' || !active) return undefined
    publishScreenTitle(pathname, title)
    return () => { retireScreenTitle(pathname, title) }
  }, [active, pathname, role, title])

  // What the native bar publishes as Back is the Back this header would
  // actually run — not the resolver's answer. A Flow that owns its Back
  // returns to an address the registry cannot know (a compose's `returnTo`,
  // a designer's edit origin); running the resolver there pops to the section
  // root instead of where the reader came from.
  const resolvedBack = navigation?.resolveBackAction(pathname) ?? null
  const effectiveBack = hideNavigation ? stageBack : flowOwnsBack && onBack
    ? { label: backLabel ?? t('header.backFrom', { title }), onBack }
    : stageBack ?? (resolvedBack
      ? { label: resolvedBack.label, onBack: () => navigation?.performBack() }
      : null)
  // A screen whose title *is* an editable field (the workflow designer) names
  // itself by that field's value: the bar says which workflow, not "Workflow
  // Designer". The placeholder stands in before the reader has typed one.
  const barTitle = titleInput ? titleInput.value || titleInput.placeholder : title
  const root = role === 'screen' && !isStage && isPhoneTabRoot(pathname) && pathname !== '/settings' && shell?.rootItemsEnabled
  const rootIds = shellItemsForRoot(getPhoneTabRootPath(pathname) ?? pathname)
  const rootShell = root && shell ? {
    items: shell.shellItems.items.filter((item) => rootIds.includes(item.id as typeof rootIds[number])),
    handlers: shell.shellItems.handlers,
  } : undefined
  const published = toPublishedBar({
    title: barTitle, subtitle, actions, navigate, onBack: effectiveBack?.onBack ?? null,
    leading: root ? { kind: 'team', label: shell.teamLabel }
      : effectiveBack ? { kind: 'back', label: effectiveBack.label } : null,
  }, rootShell)
  // Beside an iPad shell's bar a panel is a second pane of the screen, not a
  // screen over it, so it keeps its own header. A section page that draws its
  // chrome inline on a wide layout still names the screen in that bar.
  const paneBesideScreen = nativeBar && !single && role === 'panel'
  const namesWideScreen = nativeBar && !single && singleLayoutOnly
  const barOwner = useScreenBar(
    namesWideScreen ? { ...published, bar: { ...published.bar, items: [] } } : published,
    { active: active && (!singleLayoutOnly || single || namesWideScreen) && !paneBesideScreen },
  )
  const nativeBarDrawsHeader = nativeBar && active && barLayerKey !== null && !paneBesideScreen

  const customActions = (actions ?? []).filter(
    (action): action is PageHeaderCustomAction => action.kind === 'custom',
  )

  const pageBack = hideNavigation
    ? stageBack ? (
      <PhoneBackButton label={stageBack.label} onBack={stageBack.onBack} />
    ) : null
    : onBack && (flowOwnsBack || surfaceParent(pathname) !== null) ? (
      <PhoneBackButton
        label={role === 'panel' || flowOwnsBack
          ? backLabel ?? t('header.backFrom', { title })
          : effectiveBack?.label ?? backLabel ?? t('header.backFrom', { title })}
        onBack={role === 'panel' || flowOwnsBack ? onBack : effectiveBack?.onBack ?? onBack}
      />
    )
    : null

  // A page reached from its home's link rows goes back to that home. On a
  // phone the shell's own Back already leads out; beside the sidebar there is
  // no other way back, because these pages are not in it.
  const homeBack = !hideNavigation && !pageBack && !single && role === 'screen' && adminHome
    ? <PhoneBackButton label={t('header.backFrom', { title })} onBack={() => navigate(adminHome.path)} />
    : null

  if (singleLayoutOnly && !single) return null

  // A header with no layer beneath it — a screen rendered outside the stack —
  // has nothing to publish to, so it keeps drawing rather than disappearing.
  if (nativeBarDrawsHeader) {
    // The heading stays, and stays an `h1`: the settle focuses it and the
    // live region reads its text content (navigation/settle.ts), both by
    // `querySelector('h1')`. `sr-only` keeps the element and its text while
    // taking it out of the visual bar the native chrome now owns — removing
    // it would break the announcement silently.
    //
    // `eyebrow`, `leading`, `titleInput` and a `custom` action have no lane in
    // a native bar, so they stay with the page rather than being dropped: an
    // agent's avatar, a "System managed" note, the workflow-name field and the
    // board's assignee filter are content, not chrome — and dropping the field
    // would leave no way to rename at all.
    const onlyCustomActions = !eyebrow && !leading && !subtitleContent && !pageBelow && !titleAside
      && !tabs && !titleInput && customActions.length > 0
    const below = eyebrow || leading || subtitleContent || pageBelow || titleAside || tabs || titleInput
      || rename || customActions.length > 0
    return (
      <>
        <Heading className="sr-only" id={titleId}>{barTitle}</Heading>
        {below ? (
          <div className={onlyCustomActions ? 'flex min-w-0 flex-col gap-1 px-4 py-1.5' : 'flex min-w-0 flex-col gap-2 px-4 pb-2 pt-3'}>
            {titleInput ? (
              <input
                aria-label={titleInput.ariaLabel}
                {...titleInputHandlers(titleInput)}
                className={[
                  'w-full min-w-0 truncate bg-transparent text-[17px] font-bold',
                  titleInput.onCommit ? titleInputFrame(titleInput) : 'border-0 p-0',
                  'text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]',
                ].join(' ')}
                onChange={(event) => titleInput.onChange(event.target.value)}
                placeholder={titleInput.placeholder}
                value={titleInput.value}
              />
            ) : null}
            {rename && !titleInput ? (
              <RenameableTitle as="div" className="min-w-0 text-[17px] font-bold text-[color:var(--tx)]"
                inputClassName="text-[17px] font-bold" name={title} rename={rename} />
            ) : null}
            {eyebrow || leading ? (
              <div className="flex min-w-0 items-center gap-2">
                {leading}
                {eyebrow ? (
                  <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-[color:var(--tx2)]">
                    {eyebrow}
                  </span>
                ) : null}
              </div>
            ) : null}
            {subtitleContent ? <div className="min-w-0">{subtitleContent}</div> : null}
            {titleAside}
            {pageBelow}
            {tabs ? <div className="min-w-0">{tabs}</div> : null}
            {customActions.length > 0 ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {customActions.map((action) => (
                  <span key={action.id}>{action.render(false)}</span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </>
    )
  }

  return (
    <>
    <ResponsivePageHeader
      {...pageHeaderPresentation(actions)}
      className={ownsAdminDestination ? 'admin-content-screen-header' : undefined}
      items={published.bar.items}
      handlers={published.handlers}
      teamLeading={Boolean(root)}
      below={(!root && subtitle) || subtitleContent || tabs || pageBelow ? (
        <div className="flex min-w-0 flex-col gap-2">
          {!root && subtitle ? <div className="min-w-0">{subtitle}</div> : null}
          {subtitleContent ? <div className="min-w-0">{subtitleContent}</div> : null}
          {pageBelow}
          {tabs ? <div className="min-w-0">{tabs}</div> : null}
        </div>
      ) : null}
      eyebrow={eyebrow}
      heading={Heading}
      leading={root ? shell?.controls.team : role === 'panel' || hideNavigation
        ? <>{pageBack}{leading}</>
        : (
          <>
            {single && flowOwnsBack && pageBack ? pageBack : <PhoneNavigationButton />}
            {single && active && role === 'screen' && shell?.controls.team}
            {!single && pageBack ? pageBack : homeBack}
            {leading}
          </>
        )}
      title={title}
      titleAside={titleAside}
      titleId={titleId}
      titleInput={titleInput}
      titleRename={rename}
      wrapTitle={wrapTitle}
      titleTone={role === 'panel' ? 'section' : 'page'}
    />
    {active && role === 'screen' && <ShellNoticeAnchor owner={barOwner} />}
    </>
  )
}
