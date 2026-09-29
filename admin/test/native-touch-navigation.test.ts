import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'
import { projectSelectionClassName } from '../src/layouts/admin-shell/SidebarRow'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const readCssBlock = (source: string, marker: string): string => {
  const markerIndex = source.indexOf(marker)
  assert.notEqual(markerIndex, -1, `Missing CSS rule: ${marker}`)
  const openingBrace = source.indexOf('{', markerIndex)
  assert.notEqual(openingBrace, -1, `Missing opening brace for: ${marker}`)

  let depth = 0
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] !== '}') continue
    depth -= 1
    if (depth === 0) return source.slice(openingBrace + 1, index)
  }

  assert.fail(`Missing closing brace for: ${marker}`)
}

test('every native touch sidebar uses Slack-scale density while desktop remains compact', () => {
  // The Channels menu is drawn by the one sidebar menu, whose frame carries
  // the same class for every surface drawn by it.
  const menu = readSource('../src/components/shared/sidebar-menu/SidebarMenu.tsx')
  assert.match(menu, /isReactNativeWebView\(\) \? 'touch-sidebar' : ''/)
  const sidebars = [
    readSource('../src/layouts/admin-shell/ProjectsSidebarNav.tsx'),
    // Knowledge has no secondary sidebar: its section's first column is the
    // Documents Finder's root, whose rows are 44px targets by construction.
    readSource('../src/layouts/admin-shell/AdminSidebarNav.tsx'),
  ]
  const styles = readSource('../src/styles.css')

  for (const sidebar of sidebars) {
    assert.match(sidebar, /nativeTouchShell = isReactNativeWebView\(\)/)
    assert.match(sidebar, /nativeTouchShell \? 'touch-sidebar' : ''/)
  }
  assert.match(styles, /\.touch-sidebar \.admin-sec-hdr/)
  assert.match(styles, /\.touch-sidebar \.admin-sb-item/)
  assert.match(styles, /\.touch-sidebar \.admin-sb-item\.sidebar-child/)
  const projectChannelStyles = readCssBlock(
    styles,
    '.touch-sidebar .sidebar-project-children > .admin-sb-item.sidebar-child',
  )
  assert.match(projectChannelStyles, /padding-left: 8px;/)
  const phoneStyles = readCssBlock(styles, '@media (max-width: 639px)')
  const projectChannelOffset = readCssBlock(
    phoneStyles,
    '.touch-sidebar .sidebar-project-children > .admin-sb-item.sidebar-child',
  )
  assert.match(projectChannelOffset, /transform: translateX\(-1px\);/)
  assert.match(styles, /\.touch-sidebar \.sidebar-project-tile/)
  assert.match(styles, /\.touch-sidebar \.admin-sec-hdr\s*\{[\s\S]*?min-height: 38px[\s\S]*?font-size: 14px/)
  const touchMenu = readCssBlock(styles, '.touch-sidebar .sidebar-menu {')
  assert.match(touchMenu, /--menu-row: 38px;/)
  assert.match(touchMenu, /--menu-row-nested: 38px;/)
  assert.match(touchMenu, /--menu-disclosure: 32px;/)
  assert.match(styles, /\.touch-sidebar \.admin-sb-item\s*\{[\s\S]*?min-height: 38px[\s\S]*?font-size: 14px/)
  const coarsePointerStyles = readCssBlock(styles, '@media (any-pointer: coarse)')
  assert.match(coarsePointerStyles, /\.admin-compose-action/)
  assert.doesNotMatch(
    coarsePointerStyles,
    /\.touch-sidebar|\.admin-sec-hdr|\.admin-sb-item|\.sidebar-project-tile/,
  )
})

test('project folder rows become bold only in the touch sidebar', () => {
  // Which rows stand for a thing holding others is the model's
  // (channels-menu-model.test.ts); how heavy that is drawn is the menu's.
  const row = readSource('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx')
  const styles = readSource('../src/styles.css')

  assert.match(row, /data-emphasis=\{row\.emphasis\}/)
  assert.match(readCssBlock(styles, ".touch-sidebar .sidebar-menu-row[data-emphasis='strong']"), /font-weight: 600;/)
  assert.doesNotMatch(readCssBlock(styles, "\n.sidebar-menu-row[data-emphasis='strong']"), /font-weight: 600;/)
})

test('selected sidebar affordances follow the project selection hierarchy', () => {
  const styles = readSource('../src/styles.css')
  const row = readSource('../src/layouts/admin-shell/SidebarRow.tsx')
  const menuRow = readSource('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx')

  assert.match(styles, /\.admin-sb-item\.active svg/)
  assert.match(styles, /\.admin-sb-item\.active \.sidebar-row-symbol/)
  assert.match(styles, /\.admin-sb-item\.active \.sidebar-row-star/)
  assert.match(
    styles,
    /\.admin-sb-item\.active \.sidebar-row-star\s*\{\s*color: var\(--tx\)/,
  )
  assert.match(
    styles,
    /\.admin-sb-item\.active\s*\{[\s\S]*?background: color-mix\(in srgb, var\(--sb-active\) 20%, transparent\)/,
  )
  assert.match(
    styles,
    /\.admin-sb-item\.active-parent\s*\{[\s\S]*?background: color-mix\(in srgb, var\(--sb-active\) 10%, transparent\)/,
  )
  assert.match(row, /sidebar-row-symbol/)
  assert.equal(projectSelectionClassName('project-1', 'project-1'), 'active')
  assert.equal(projectSelectionClassName('project-1', 'project-1', 'channel-1'), 'active-parent')
  assert.equal(projectSelectionClassName('project-1', 'project-2'), '')
  // The one sidebar menu says the same two states on the row itself, and
  // draws them in the same two strengths.
  assert.match(menuRow, /data-menu-state=\{row\.selection\}/)
  assert.match(
    styles,
    /\.sidebar-menu-row\[data-menu-state='current'\][^{]*\{[\s\S]*?var\(--sb-active\) 20%, transparent\)/,
  )
  assert.match(
    styles,
    /\.sidebar-menu-row\[data-menu-state='ancestor'\][^{]*\{[\s\S]*?var\(--sb-active\) 10%, transparent\)/,
  )
})

test('secondary sidebar menus do not repeat the active tab title above their items', () => {
  const projects = readSource('../src/layouts/admin-shell/ProjectsSidebarNav.tsx')
  const admin = readSource('../src/layouts/admin-shell/AdminSidebarNav.tsx')

  assert.doesNotMatch(projects, /text-\[15px\] font-bold text-\[color:var\(--tx\)\]">Projects<\/span>/)
  assert.doesNotMatch(admin, /text-\[15px\] font-bold text-\[color:var\(--tx\)\]">Admin<\/span>/)
})

test('project action menus render in the document overlay layer instead of the clipped sidebar', () => {
  // The one sidebar menu's row menu is the admin's one anchored overlay, which
  // leaves the page tree through the overlay portal.
  const rowMenu = readSource('../src/components/shared/sidebar-menu/SidebarRowMenu.tsx')
  const popover = readSource('../src/components/overlays/Popover.tsx')
  // The Projects sidebar's row (and its menu) live in ProjectRow.tsx now;
  // ProjectsSidebarNav.tsx is the orchestrator (06-F5).
  const projectRow = readSource('../src/layouts/admin-shell/ProjectRow.tsx')
  const rowMenuHook = readSource('../src/layouts/admin-shell/useSidebarRowMenu.ts')

  assert.match(rowMenu, /from '\.\.\/\.\.\/overlays\/Popover'/)
  assert.match(rowMenu, /<Popover\s+anchorRef=\{triggerRef\}/)
  assert.doesNotMatch(rowMenu, /createPortal\(|getBoundingClientRect/)
  assert.match(popover, /<OverlayPortal/)
  assert.match(projectRow, /createPortal\(/)
  assert.match(projectRow, /document\.body/)
  assert.match(projectRow, /from '\.\/useSidebarRowMenu'/)
  assert.match(rowMenuHook, /window\.addEventListener\('scroll', onClose, true\)/)
  assert.match(rowMenuHook, /window\.addEventListener\('resize', onClose\)/)
  assert.match(rowMenuHook, /document\.addEventListener\('keydown', onKeyDown\)/)
})

test('avatar tiles are rounded squares and touch navigation uses sidebar-coloured presence cutouts', () => {
  const channelsMenu = readSource('../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx')
  const personRow = readSource('../src/layouts/admin-shell/channels-menu/rows.tsx')
  const avatar = readSource('../src/components/shared/UserAvatar.tsx')
  const agentAvatar = readSource('../src/components/shared/AgentAvatar.tsx')
  const teamAvatar = readSource('../src/components/primitives/TeamAvatar.tsx')
  const badge = readSource('../src/components/primitives/PresenceBadge.tsx')

  // Direct messages and Starred build a person's row through one function.
  assert.equal(personRow.match(/<UserAvatar\b/g)?.length, 1)
  assert.match(channelsMenu, /candidates\.filter\(.*\)\.map\(\(person\) => personRow\(person, false\)\)/)
  assert.match(personRow, /return personRow\(entry\.person, true, 'starred:'\)/)
  assert.match(personRow, /presenceRingWidth=\{input\.touch \? 3 : undefined\}/)
  assert.match(personRow, /ringColor=\{input\.touch \? 'var\(--sb\)' : undefined\}/)
  assert.match(personRow, /showPresence=\{input\.touch\}/)
  assert.match(personRow, /showStatus=\{false\}/)
  assert.match(personRow, /<UserStatusEmoji/)
  // The shape is no longer each primitive's own decision: all three route
  // through IdentityTile, which derives the radius from the rendered size.
  assert.match(avatar, /<IdentityTile/)
  assert.match(agentAvatar, /<IdentityTile/)
  assert.match(teamAvatar, /<IdentityTile/)
  for (const source of [avatar, agentAvatar, teamAvatar]) {
    assert.doesNotMatch(source, /rounded-(?:full|sm|md|lg|xl|2xl|3xl)/)
  }
  assert.doesNotMatch(channelsMenu, /shape=/)
  assert.doesNotMatch(personRow, /shape=/)
  assert.match(badge, /ringWidth = 2/)
})

test('the native phone home chrome delegates team, history, account, and Channels creation actions to the web shell', () => {
  const shell = readSource('../src/layouts/AdminShellLayout.tsx')
  const account = readSource('../src/layouts/admin-shell/UserMenuTrigger.tsx')
  const accountPopover = readSource('../src/layouts/admin-shell/UserMenuPopover.tsx')
  const creation = readSource('../src/layouts/admin-shell/NativeCreationBridge.tsx')
  const nativeShell = readSource('../src/lib/native-shell.ts')
  const phoneChrome = readSource('../../mobile/src/components/NativePhoneConversationMenuChrome.tsx')
  const creationMenu = readSource('../../mobile/src/components/NativeCreationMenu.tsx')
  const phoneCreationOptions = readSource('../../mobile/src/lib/native-creation-menu.ts')
  const phoneHeader = readSource('../../mobile/src/components/NativePhoneHeader.tsx')
  const phoneNavigationProvider = readSource('../src/layouts/admin-shell/PhoneNavigationProvider.tsx')
  const ipadTeam = readSource('../../mobile/src/components/IpadNativeTeamSwitcher.tsx')
  const nativeTeamAvatar = readSource('../../mobile/src/components/NativeTeamAvatar.tsx')
  const nativePresentation = readSource('../../mobile/src/components/native-shell-presentation.ts')
  const teamSwitcher = readSource('../src/layouts/admin-shell/TeamSwitcher.tsx')
  const nativeApp = readSource('../../mobile/App.tsx')
  const nativeAvatarSource = readSource('../../mobile/src/lib/native-avatar-source.ts')

  assert.match(shell, /useNativePhoneApp/)
  assert.match(shell, /useNativeLargePhoneLandscapeApp/)
  assert.match(shell, /ResizableSidebar fixed=\{nativeLargePhoneLandscape\}/)
  // The tab-root set (channels/projects/knowledge/settings/search) lives in
  // the surface registry so shell, tab bar, and Back agree.
  assert.match(shell, /isPhoneTabRoot,/)
  const surfaces = readSource('../src/navigation/surfaces.ts')
  assert.ok(surfaces.includes(String.raw`/^\/search$/`))
  assert.match(shell, /<TeamSwitcher variant="native-bridge" \/>/)
  assert.match(shell, /<NativeIPadToolbarBridge \/>/)
  assert.match(shell, /<UserMenuTrigger\s+nativeShellBridge/)
  assert.match(account, /__nessieToggleAccountMenu/)
  assert.match(account, /__nessieToggleFocusMode/)
  assert.match(accountPopover, /to="\/feedback"/)
  assert.match(accountPopover, /t\('overhaul\.sendFeedback'\)/)
  assert.match(accountPopover, /to="\/settings"/)
  assert.doesNotMatch(account, /showFeedbackLink/)
  assert.match(account, /type: 'nessie:account'/)
  assert.match(account, /userPresence: selfPresence\?\.state \?\? 'offline'/)
  assert.match(account, /userFocusMode: focusModeEnabled/)
  assert.match(account, /language,/)
  assert.match(phoneHeader, /accountFocusModeEnabled/)
  assert.match(phoneHeader, /NativeFocusModeButton/)
  assert.match(nativeApp, /onToggleFocusMode=\{nativeActions\.toggleFocusMode\}/)
  assert.match(nativeShell, /requestNativeFullRefresh/)
  assert.match(nativeShell, /type: 'nessie:full-refresh'/)
  assert.match(creation, /onCreateProject\(\)/)
  assert.match(creation, /onCreateChannel\(\)/)
  assert.match(creation, /onCreateMessage\(\)/)
  assert.match(creation, /onCreateAgent\(\)/)
  // The band and its contents are two decisions on iOS: the band is constant
  // so the WebView frame cannot move with navigation, while the team and
  // account lanes still belong to a tab root.
  assert.match(nativeApp, /shouldShowNativePhoneNavBar\(/)
  assert.match(nativeApp, /shouldShowNativePhoneRootLanes\(/)
  assert.match(nativeApp, /supportsLargeDisplayRotation\(/)
  assert.match(nativeApp, /displayCanRotate && isLandscape\(/)
  assert.match(nativeApp, /large-phone-landscape/)
  assert.match(
    nativeApp,
    /showNativePhoneCreationActions = showNativePhoneRootLanes/,
  )
  assert.match(nativeApp, /landscape=\{largePhoneLandscape\}/)
  assert.match(phoneNavigationProvider, /useNativeLargePhoneLandscapeApp/)
  assert.match(phoneNavigationProvider, /returnedToPortrait/)
  assert.match(phoneNavigationProvider, /getPhoneTabRootPath\(location\.pathname\)/)
  assert.match(nativeApp, /creationAccentColor=\{strongAccent\}/)
  assert.match(nativeApp, /showCreationActions=\{showNativePhoneCreationActions\}/)
  assert.match(creationMenu, /const AnimatedPressable = Animated\.createAnimatedComponent\(Pressable\)/)
  assert.match(creationMenu, /Animated\.timing\(progress,/)
  assert.match(creationMenu, /styles\.morphingMessageAction/)
  assert.match(creationMenu, /copy\.creation\.openMenu/)
  assert.match(phoneHeader, /accessibilityLabel=\{copy\.toolbar\.back\}/)
  assert.match(phoneHeader, /accessibilityLabel=\{copy\.toolbar\.forward\}/)
  assert.match(phoneHeader, /onToolbarAction\('history'\)/)
  assert.match(phoneHeader, /landscape \? \(/)
  assert.match(phoneHeader, /getNativePhoneHeaderHeight\(landscape\)/)
  assert.match(phoneHeader, /paddingHorizontal: NATIVE_PHONE_LANDSCAPE_HORIZONTAL_GUTTER/)
  assert.doesNotMatch(phoneChrome, /openSearchOverlay/)
  assert.match(creationMenu, /messageActionSlot/)
  assert.doesNotMatch(creationMenu, /Start a new channel, project, or direct message/)
  assert.match(creationMenu, /createDescription: \{ fontSize: 10, lineHeight: 13 \}/)
  assert.match(creationMenu, /createTitle: \{ fontSize: 14, fontWeight: '700', lineHeight: 17 \}/)
  assert.match(creationMenu, /messageActionText: \{ fontSize: 15, fontWeight: '700', lineHeight: 18 \}/)
  assert.match(creationMenu, /backgroundColor: accentColor/)
  // The sheet's rows are data now (one Pressable over NATIVE_CREATION_OPTIONS,
  // less Ticket for somebody with no project), so the copy is asserted where
  // it lives rather than in the component.
  assert.match(creationMenu, /visibleNativeCreationOptions\(offersTicket\)\.map/)
  assert.match(creationMenu, /Message/)
  // One control, two lanes: the phone hands it the screen, the iPad its
  // pinned channels column.
  assert.match(phoneChrome, /<NativeCreationMenu/)
  assert.match(nativeApp, /<NativeCreationMenu/)
  assert.match(phoneCreationOptions, /action: 'project'/)
  assert.match(phoneCreationOptions, /action: 'channel'/)
  assert.match(phoneCreationOptions, /action: 'agent'/)
  assert.match(phoneCreationOptions, /action: 'ticket'/)
  assert.match(creation, /onCreateTicket\?\.\(\)/)
  // The avatar is read once and posted on both the team message and the
  // legacy workspace one, so the source shape is a local, not an inline read.
  assert.match(teamSwitcher, /const avatarImageUrl = active\?\.avatarImageUrl \?\? null/)
  assert.match(
    teamSwitcher,
    /type: 'nessie:team',\s+teamAvatarUrl: avatarImageUrl,\s+teamAvatarRevision: avatarRevision,/,
  )
  // LEGACY_NATIVE_SHELL: installed builds recognise only this message, so it
  // keeps its field untouched — the raw URL, and never a revision.
  assert.match(teamSwitcher, /type: 'nessie:workspace', workspaceAvatarUrl: avatarImageUrl/)
  // Installed builds still speak the old message, so the reducer accepts either field.
  assert.match(
    nativePresentation,
    /teamAvatarUrl: optionalText\(message\.teamAvatarUrl \?\? message\.workspaceAvatarUrl\)/,
  )
  // …and the legacy message that follows must not reset the revision the
  // current one just delivered, or it would trigger a second reload.
  assert.match(nativePresentation, /teamAvatarRevision: message\.type === 'nessie:team'/)
  // The revision is the only upload signal the native chrome gets — the URL
  // never changes — so the shell reloads on every bump past the initial 0
  // (where the tile's own mount load is already in flight) and on every
  // return to the foreground, the one moment a picture replaced on another
  // device can be noticed.
  assert.match(nativeApp, /if \(teamAvatarRevision > 0\) requestNativeAvatarRefresh\(\)/)
  assert.match(nativeApp, /\}, \[teamAvatarRevision\]\)/)
  assert.match(
    nativeApp,
    /if \(nativeAppForeground\.current\) \{[\s\S]*?requestNativeAvatarRefresh\(\)/,
  )
  // The loader defeats the URL-keyed caches by revalidating every load — the
  // memo keeps the etag for the next If-None-Match, not bytes it trusts — so
  // a 304 is the only response that keeps the picture already on screen.
  assert.match(nativeAvatarSource, /'If-None-Match': previous\?\.etag \?\? UNKNOWN_ETAG/)
  assert.match(nativeAvatarSource, /if \(response\.status === 304 && previous\) return previous\.source/)
  assert.match(nativeApp, /teamAvatarUrl=\{nativeTeamAvatarUrl\}/)
  assert.match(phoneHeader, /<NativeTeamAvatar/)
  assert.ok(
    phoneHeader.indexOf('accessibilityLabel={`${copy.account.switchTeam}')
      < phoneHeader.indexOf('<NativePhoneToolbarControls')
      && phoneHeader.indexOf('<NativePhoneToolbarControls')
        < phoneHeader.lastIndexOf('accessibilityLabel={copy.account.menu}'),
  )
  assert.match(ipadTeam, /<NativeTeamAvatar/)
  assert.match(nativeTeamAvatar, /const useAvatarImageSource/)
  assert.match(nativeTeamAvatar, /<SvgXml height=\{size\} width=\{size\} xml=\{source\.xml\} \/>/)
  assert.match(nativeTeamAvatar, /source=\{\{ uri: source\.uri \}\}/)
  assert.match(nativeTeamAvatar, /onError=\{\(\) => setFailedRasterUrl\(source\.uri\)\}/)
})

test('the account menu restores Debug after feedback on every shell', () => {
  const popover = readSource('../src/layouts/admin-shell/UserMenuPopover.tsx')
  const trigger = readSource('../src/layouts/admin-shell/UserMenuTrigger.tsx')

  assert.doesNotMatch(popover, /MeAuth|providerLabel|account\)\}/)
  assert.doesNotMatch(trigger, /auth=\{me\.auth\}/)
  const availability = popover.indexOf('<PresenceControl />')
  const status = popover.indexOf('<StatusSection onClose={onClose} />')
  // Alerts sits in the one menu every shell opens: on a phone and in the
  // native apps there is no top bar to hold the bell (plan §6.1).
  const alerts = popover.indexOf('to="/alerts"')
  const settings = popover.indexOf('to="/settings"')
  const feedback = popover.indexOf('to="/feedback"')
  const debug = popover.indexOf("tCommon('sessionDebug.shortTitle')")
  const signOut = popover.indexOf("t('overhaul.signOut')")

  assert.ok(availability >= 0 && availability < status)
  assert.ok(status < alerts)
  assert.ok(alerts < settings)
  assert.ok(settings < feedback)
  assert.ok(feedback < debug)
  assert.ok(debug < signOut)
  assert.match(
    popover.slice(feedback, signOut),
    /<div className="admin-account-menu-divider" \/>/,
  )
  assert.match(popover, /<Settings aria-hidden="true" strokeWidth=\{2\} \/>/)
  assert.match(popover, /<CircleHelp aria-hidden="true" strokeWidth=\{2\} \/>/)
  assert.match(trigger, /<SessionDebugDialog/)
  assert.match(trigger, /buildSessionDebugDump\(me\)/)
  assert.match(popover, /<LogOut aria-hidden="true" strokeWidth=\{2\} \/>/)
  // The computers a person paired remain under Your settings.
  assert.doesNotMatch(popover, /ExecutorSection|DebugTokenButton/)
})

test('the native Admin actions retain the cache-busting full refresh', () => {
  const adminNav = readSource('../src/layouts/admin-shell/AdminSidebarNav.tsx')
  const nativeApp = readSource('../../mobile/App.tsx')
  // The boot-recovery state machine moved into its own hook; App.tsx wires the
  // `nessie:full-refresh` message to it.
  const bootRecovery = readSource('../../mobile/src/lib/use-native-boot-recovery.ts')

  assert.match(adminNav, /isReactNativeWebView\(\) \? \(/)
  assert.match(adminNav, /onClick=\{requestNativeFullRefresh\}/)
  assert.doesNotMatch(adminNav, /DebugTokenButton/)
  assert.match(adminNav, /t\('adminNav\.fullRefresh'\)/)
  assert.equal(catalogText('shell', 'adminNav.fullRefresh'), 'Full refresh')
  assert.match(nativeApp, /msg.type === 'nessie:full-refresh'/)
  assert.match(nativeApp, /bootRecovery\.fullRefreshWebView\(\)/)
  assert.match(bootRecovery, /setReloadPath\(currentPathRef.current\)/)
  assert.match(bootRecovery, /setWebviewKey\(\(key\) => key \+ 1\)/)
})

test('the native phone shell clears the glass tab bar within the WebView content', () => {
  const shell = readSource('../src/layouts/AdminShellLayout.tsx')
  // The page scroll shell is the layer's (a route's subtree and a nested
  // stage's container both carry it).
  const phoneLayer = readSource('../src/layouts/admin-shell/PhoneNavigationLayer.tsx')
  const nestedStage = readSource('../src/navigation/NestedStage.tsx')
  const styles = readSource('../src/styles.css')

  assert.match(shell, /showNativePhoneTabBar = nativePhoneApp && !isComposeRoute/)
  assert.match(shell, /showNativePhoneTabBar \? 'has-native-phone-tabbar' : ''/)
  // The class now arrives through `pageClassName`, which adds the fill variant
  // for a surface that owns its own scroller; the shell class itself is still
  // on every page.
  assert.match(phoneLayer, /className=\{pageClassName\(/)
  assert.match(phoneLayer, /: 'phone-navigation-page'/)
  assert.match(phoneLayer, /data-phone-navigation-page/)
  assert.match(nestedStage, /container\.className = 'phone-navigation-page'/)
  assert.match(nestedStage, /setAttribute\('data-phone-navigation-page', ''\)/)
  assert.match(
    styles,
    /\.phone-navigation-page\s*\{[\s\S]*?overflow-y: auto[\s\S]*?overscroll-behavior-y: contain/,
  )
})

test('Safari and Android browser tab roots reuse the mobile team, recents, and account controls', () => {
  const shell = readSource('../src/layouts/AdminShellLayout.tsx')
  const header = readSource('../src/layouts/admin-shell/MobileWebHomeHeader.tsx')
  const team = readSource('../src/layouts/admin-shell/TeamSwitcher.tsx')

  assert.match(shell, /showMobileWebHomeHeader = showWebTabBar && showPhoneTabRoot/)
  assert.match(shell, /<MobileWebHomeHeader onLogout=\{shell.logoutAndRedirect\} \/>/)
  assert.match(header, /<TeamSwitcher variant="mobile-header" \/>/)
  assert.match(header, /<RecentChannelsControl/)
  // A phone browser has no top bar, so the bell stands in its home header.
  assert.match(header, /<AlertsBell buttonClassName="mobile-web-home-action" \/>/)
  assert.match(header, /<UserMenuTrigger/)
  assert.doesNotMatch(header, /showFeedbackLink/)
  assert.match(team, /variant\?: 'mobile-header' \| 'native-bridge' \| 'rail'/)
})

test('sidebar action menus have room to read and tap their choices', () => {
  const styles = readSource('../src/styles.css')

  assert.match(styles, /\.admin-sidebar-menu\s*\{[\s\S]*?border-radius: 12px[\s\S]*?padding: 6px/)
  assert.match(styles, /\.admin-sidebar-menu button\s*\{[\s\S]*?border-radius: 8px[\s\S]*?padding: 10px 12px/)
  assert.match(
    styles,
    /\.admin-sidebar-menu \[role="button"\]\s*\{[\s\S]*?border-radius: 8px[\s\S]*?padding: 10px 12px/,
  )
})

test('an open row menu dismisses when the person taps outside it', () => {
  // Outside press, Escape and Back are the overlay's, so a row menu cannot be
  // drawn without them; the menu only says what closing is.
  const rowMenu = readSource('../src/components/shared/sidebar-menu/SidebarRowMenu.tsx')
  const menu = readSource('../src/components/shared/sidebar-menu/SidebarMenu.tsx')

  assert.match(rowMenu, /const close = \(\) => setOpenMenuRowId\(null\)/)
  assert.match(rowMenu, /onClose=\{close\}/)
  // One at a time, and none that outlives the page it was opened on.
  assert.match(rowMenu, /const open = openMenuRowId === rowId/)
  assert.match(menu, /useEffect\(\(\) => \{ setOpenMenuRowId\(null\) \}, \[pathname\]\)/)
})

test('the iPad reports its pinned list column so the shell can float the creation control over it', () => {
  const shell = readSource('../src/layouts/AdminShellLayout.tsx')
  const column = readSource('../src/layouts/admin-shell/native-list-column.ts')
  const resizable = readSource('../src/layouts/admin-shell/ResizableSidebar.tsx')
  const styles = readSource('../src/styles.css')
  const nativeApp = readSource('../../mobile/App.tsx')
  const nativeMessage = readSource('../../mobile/src/lib/native-shell-message.ts')
  const nativePresentation = readSource('../../mobile/src/components/native-shell-presentation.ts')
  const nativeShell = readSource('../../mobile/src/lib/native-shell.ts')

  // One bridge for both native shells: the phone's floating action and the
  // iPad's column control call the same create handlers.
  assert.match(shell, /nativeIPadApp \|\| nativePhoneApp \? \(\s*<NativeCreationBridge/)
  // The column is resizable and its width is a per-section preference, so the
  // shell is told where it stands rather than deriving it.
  assert.match(resizable, /useNativeListColumnBridge\(sidebarRef, section\)/)
  assert.match(column, /type: LIST_COLUMN_MESSAGE_TYPE/)
  assert.match(column, /new ResizeObserver\(report\)/)
  // Unmounting retires the column, so native chrome drawn over it never
  // outlives the column itself.
  assert.match(column, /post\(RETIRED_LIST_COLUMN\)/)
  assert.match(nativeMessage, /isListColumnMessage/)
  assert.match(nativePresentation, /listColumn: message\.section === null/)
  // The control belongs to the channels column, whatever screen is beside it.
  assert.match(nativeApp, /listColumn\?\.section === 'channels'/)
  assert.match(nativeApp, /nativeListColumnClearanceScript\(/)
  assert.match(nativeShell, /--nessie-native-list-column-clearance/)
  assert.match(styles, /--nessie-native-list-column-clearance, 0px/)
})
