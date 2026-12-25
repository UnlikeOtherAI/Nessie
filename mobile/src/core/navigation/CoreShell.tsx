import { useCallback, useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { NessieToastHost, type NessieToast } from '@nessie/mobile-ui'
import type { NativeChatAction } from '../../../modules/nessie-chat'
import { APP_VARIANT } from '../../app-variant'
import { AdminHost, type AdminHostProps } from '../../admin-host'
import { AndroidPage, returningToAndroid } from '../../components/AndroidPages'
import { DictationPaletteProvider } from '../../components/DictationSurface'
import { nativeChatPalette } from '../../components/native-chat-palette'
import type { NativeShellPresentation } from '../../components/native-shell-presentation'
import {
  hasCachedNativeHome, onNativeMore, presentNativeMore, readStartupNativeTabs,
  updateNativeMorePalette,
} from '../../components/NativeChannelsHome'
import { NativeDictation } from '../../components/NativeDictation'
import { chatApiOrigin, chatModule } from '../../components/NativeScreens'
import { NativeShellFrame } from '../../components/NativeShellFrame'
import { nativeCopyFor } from '../../i18n/native'
import { useNativeLocale } from '../../i18n/use-native-locale'
import { isLargeLandscapeWindow } from '../../lib/phone-orientation'
import { androidDockClearance } from '../../lib/android-dock'
import { NATIVE_MORE_TAB_INDEX } from '../../lib/compact-native-tab-navigation'
import { getIphoneTabBarHostHeight } from '../../lib/iphone-tab-bar'
import { NATIVE_CREATION_LANE_CLEARANCE } from '../../lib/native-creation-menu'
import { useNativeMemoryWarning } from '../../lib/native-memory-warning'
import { NATIVE_STACK_IDLE, parseNativeStackTop, type NativeStackTop } from '../../lib/native-stack'
import { nativeTabTitles, TABS } from '../../lib/tabs'
import { useDirectAndroidUpdate } from '../../lib/use-direct-android-update'
import { useNativeShellDisplay, type NativeShellDisplay } from '../../lib/use-native-shell-display'
import { ProjectTabPictures } from './ProjectTabPictures'
import { isFullScreenTaskRoute, type CoreLayout } from './address'
import { FAMILY_WIDE, familyChromeModel, familyColumnWidth, familyPlace, familyTabOf } from './family-chrome'
import { ScreenTheme } from '../theme/ScreenTheme'
import { AndroidMoreSheet } from './AndroidMoreSheet'
import { AndroidScreenLayers } from './AndroidScreenLayers'
import { reportCoreFault, runningCore, stackChrome } from './create-core'
import { IosSheet, StackView } from './IosScreens'
import { HoldScreen } from './HoldScreen'
import { stackOf } from './reducer'
import { reportsAt } from './shake-report'
import { useNativeModules, useShakeReport, useShellEvents } from './use-shell-events'

const IS_ANDROID = Platform.OS === 'android'
/** The width from which Compose pages leave room for a list (`androidPageColumns`). */
const ANDROID_WIDE = 720

const IS_FAMILY = APP_VARIANT.id === 'family'
/** The family's bar before it has measured itself: an icon over a word, above the home indicator. */
const FAMILY_BAR = 56

const layoutOf = (display: NativeShellDisplay): CoreLayout => IS_FAMILY
  // A family's screens have the whole window: a tablet's column holds its sections, never a list.
  ? { platform: IS_ANDROID ? 'android' : 'ios', besideList: false }
  : IS_ANDROID ? { platform: 'android', besideList: display.tablet && display.windowWidth >= ANDROID_WIDE }
    : { platform: 'ios', besideList: display.nativeFormFactor === 'ipad' }

/** Clients also has two columns on a large phone held sideways, on the web and in both apps alike. */
const withClientsColumn = (layout: CoreLayout, display: NativeShellDisplay): CoreLayout => ({
  ...layout,
  clientsColumn: !IS_FAMILY && !layout.besideList
    && isLargeLandscapeWindow({ height: display.windowHeight, width: display.windowWidth }),
})

const NO_SCREEN: NonNullable<AdminHostProps['entry']> = { key: '', address: '' }

/**
 * The app (docs/navigation/native-stack.md, "The app core"). `AppCore` decides
 * what is open; this component draws the frame around it and passes on what the
 * system and the person do.
 */
export function CoreShell() {
  const { locale, copy: nativeCopy, ready: localeReady } = useNativeLocale()
  useDirectAndroidUpdate(nativeCopy, localeReady)
  useNativeMemoryWarning()
  useNativeModules()
  const display = useNativeShellDisplay()
  const layout = withClientsColumn(layoutOf(display), display)
  const [{ core, android, stack }] = useState(() => runningCore(layout, locale))
  const { state, sections } = useSyncExternalStore(core.navigation.subscribe, core.navigation.getView)
  const session = useSyncExternalStore(core.store.subscribe, core.store.getState)
  const presentation = useSyncExternalStore(core.chrome.subscribe, core.chrome.getState)
  const hold = useSyncExternalStore(core.hold.subscribe, core.hold.getState)

  const [stackTop, setStackTop] = useState(NATIVE_STACK_IDLE)
  const [creationOwner, setCreationOwner] = useState<string | null>(null)
  const [statusInkRevision, refreshStatusInk] = useReducer((revision: number) => revision + 1, 0)
  const [dismissMenusVersion, dismissMenus] = useReducer((version: number) => version + 1, 0)
  const [moreOpen, setMoreOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const [entering, setEntering] = useState(false)
  const [familyBar, setFamilyBar] = useState(0)
  const [toast, setToast] = useState<NessieToast | null>(null)
  const [startupTabs] = useState(readStartupNativeTabs)
  /** The tab touched while the session was still on its way. */
  const [chosenTab, setChosenTab] = useState<string | null>(null)
  const [cachedHome] = useState(hasCachedNativeHome)
  const [launch, setLaunch] = useState(() => ({ shown: returningToAndroid(), painted: false }))

  const { besideList, clientsColumn, platform } = layout
  useEffect(() => {
    core.setLayout({ besideList, clientsColumn, platform })
  }, [core, besideList, clientsColumn, platform])
  useEffect(() => { core.setLocale(locale) }, [core, locale])
  useEffect(() => { stack?.setChrome(stackChrome(core.chrome, locale)) }, [core, stack, locale, presentation])
  useShellEvents(core)
  useEffect(() => core.onNotice(({ title, body, actionLabel, open }) => setToast({
    message: body ? `${title}\n${body}` : title, actionTitle: actionLabel, onAction: open,
  })), [core])
  useEffect(() => core.onTeamPicker(() => setPickerOpen(true)), [core])
  useEffect(() => {
    if (cachedHome && chatApiOrigin) stack?.showCachedHome(chatApiOrigin)
    core.start().catch(reportCoreFault)
  }, [cachedHome, core, stack])

  /** What only the frame answers. The core gets the rest. */
  const receive = useCallback((event: NativeChatAction): void => {
    const { id, owner, value } = event
    if (id === 'creation-available') {
      setCreationOwner(current => value === 'true' ? owner : current === owner ? null : current)
    } else if (id === 'status-ink') refreshStatusInk()
    else if (owner === 'stack' && id === 'state') {
      const next = parseNativeStackTop(value)
      if (next) setStackTop(current => sameTop(next, current) ? current : next)
    } else {
      // The first screen of the session is drawn, so the list of the last run can go.
      if (id === 'ready') {
        setLaunch(current => current.shown ? { ...current, shown: false } : current)
      }
      core.receive(event)
    }
  }, [core])
  useEffect(() => {
    if (IS_ANDROID) return undefined
    const creation = chatModule?.addListener('onCreation', receive)
    const ink = chatModule?.addListener('onStatusInk', refreshStatusInk)
    return () => {
      creation?.remove()
      ink?.remove()
    }
  }, [receive])

  const signedIn = session.phase === 'signed-in' && sections !== null
  const top = stackOf(state).at(-1)
  const currentPath = signedIn ? top?.address ?? null : null
  const tabs = useMemo(() => sections?.tabs ?? startupTabs ?? nativeTabTitles(nativeCopyFor(locale).tabs, TABS),
    [sections, startupTabs, locale])
  const selected = signedIn ? state.selected : chosenTab ?? tabs[0]?.key
  const index = Math.max(0, tabs.findIndex(tab => tab.key === selected))
  useEffect(() => { if (signedIn) setChosenTab(null) }, [signedIn])
  // The list of another person or team says for itself whether something can be created there.
  useEffect(() => setCreationOwner(null), [state.generation])
  const chooseTab = useCallback((key: string): void => {
    const tab = tabs.find(item => item.key === key)
    if (!tab) return
    dismissMenus()
    if (!core.store.session()) setChosenTab(key)
    core.selectTab(key, tab.path)
  }, [core, tabs])

  const morePalette = useMemo(() => nativeChatPalette(presentation, 0, locale), [presentation, locale])
  useEffect(() => { updateNativeMorePalette(morePalette) }, [morePalette])
  useEffect(() => onNativeMore(event => {
    if (event.type === 'select') chooseTab(event.id)
    else if (event.type === 'order') void core.reorder(event.ids)
    else setMoreOpen(event.visible)
  }), [chooseTab, core])
  const openMore = () => IS_ANDROID ? setMoreOpen(true)
    : presentNativeMore(tabs, index, NATIVE_MORE_TAB_INDEX, morePalette)

  // A cold start waits behind the splash, or behind the list of the last run. Later waits have a screen of their own.
  const [booted, setBooted] = useState(false)
  useEffect(() => { if (session.phase !== 'restoring') setBooted(true) }, [session.phase])
  const starting = session.phase === 'restoring' && !booted
  const Gate = core.slots.SignedOut
  const gate = Gate === null || session.phase === 'signed-in' || starting ? null
    : <Gate core={core} state={session} presentation={presentation} locale={locale} />
  /** What stands in front of every screen: the way in, or the reason there is none now. */
  const front = gate ?? (signedIn && hold ? <HoldScreen hold={hold} palette={morePalette} receive={receive} /> : null)
  const launching = IS_ANDROID && launch.shown && front === null
    && (starting || (signedIn && currentPath === '/channels' && !top?.missing))

  const fullScreen = currentPath !== null && isFullScreenTaskRoute(currentPath, display.tablet)
  const familyAt = IS_FAMILY
    ? familyPlace({ width: display.windowWidth, wide: display.tablet && display.windowWidth >= FAMILY_WIDE }) : null
  const familyBarHeight = familyBar || FAMILY_BAR + display.insets.bottom
  const sideTabs = display.duoLayout !== null && !IS_FAMILY
  const landscapeRail = display.nativeFormFactor === 'large-phone-landscape' && sideTabs
  const clearance = familyAt
    // Compose pages keep the system bar's room themselves; UIKit keeps the home indicator's.
    ? display.androidKeyboardOpen ? 0
      : familyAt === 'bar' ? familyBarHeight : IS_ANDROID ? display.insets.bottom : 0
    : IS_ANDROID ? display.androidKeyboardOpen ? 0
      : androidDockClearance(display.insets.bottom, !sideTabs && !fullScreen)
    : display.keyboardOpen || besideList || landscapeRail || fullScreen ? 0
      : getIphoneTabBarHostHeight(display.insets.bottom)
  const covered = moreOpen || pickerOpen || entering
  useShakeReport(core, signedIn && !front && !launching && !covered && !state.sheet && reportsAt(currentPath))
  const { key: adminKey, address: adminAddress, intent: adminIntent } = core.adminEntry() ?? NO_SCREEN
  const adminEntry = useMemo(() => adminKey
    ? { key: adminKey, address: adminAddress, ...(adminIntent ? { intent: adminIntent } : {}) } : null,
  [adminKey, adminAddress, adminIntent])
  const palette = (theme: NativeShellPresentation): Record<string, string> => ({
    ...nativeChatPalette(theme, clearance, locale),
    // The room under a family screen that has no bar.
    ...familyAt && { floor: String(display.androidKeyboardOpen ? 0 : display.insets.bottom) },
  })
  const { Announcement, Entry, TeamPicker: Picker } = core.slots
  /** A first screen has nothing at its foot that a person writes in or decides with. */
  const announces = signedIn && !front && stackOf(state).length === 1 && !state.sheet && !covered
    && !display.keyboardOpen && !display.androidKeyboardOpen

  const family = familyAt ? {
    model: familyChromeModel(tabs, sections?.barCount ?? tabs.length, selected ?? '', familyAt, presentation),
    palette: palette(presentation), width: familyColumnWidth(familyAt, presentation.family?.view),
    barHeight: familyBarHeight, barShown: stackOf(state).length <= 1, floor: display.insets.bottom,
    onSelect: (section: string) => {
      const tab = familyTabOf(section)
      if (tab) chooseTab(tab)
    },
    onBarHeight: setFamilyBar,
  } : null

  return (
    <>
      <NativeShellFrame starting={starting} cachedHomeExpected={cachedHome && starting}
        renderLaunchList={launching ? theme => <AndroidPage owner="" palette={palette(theme)}
          onAction={({ nativeEvent: { id, value } }) => {
            if (id === 'ready') setLaunch(current => ({ ...current, painted: true }))
            else if (id === 'open-or-missing') setLaunch({ shown: false, painted: false })
            else if (id === 'navigate') core.navigation.link(value)
          }} /> : null}
        launchListPainted={launch.painted} front={front} stackTop={stackTop}
        renderScreens={(theme, creationClearance) => android
          ? <AndroidScreenLayers screens={android} palette={palette(theme)} covered={covered} receive={receive} />
          : <StackView family={IS_FAMILY} receive={receive}
            palette={{ ...palette(theme), creationClearance: String(creationClearance) }} />}
        renderSheets={theme => stack && state.sheet
          ? <IosSheet key={state.sheet.key} address={state.sheet.address} owner={core.owner(state.sheet.key)}
            palette={nativeChatPalette(theme, 0, locale)} receive={receive} /> : null}
        currentPath={currentPath} atTabRoot={stackOf(state).length <= 1} fullScreen={fullScreen}
        tabs={tabs} index={index} onMore={openMore}
        onIndexChange={next => { if (tabs[next]) chooseTab(tabs[next].key) }}
        creationAvailable={creationOwner !== null} creationCovered={covered || state.sheet !== null}
        dismissCreationMenuVersion={dismissMenusVersion} onCreate={action => core.create(action)}
        display={display} family={family} nativeCopy={nativeCopy} presentation={presentation}
        statusInkRevision={statusInkRevision} />
      {sections && <ProjectTabPictures core={core} projects={sections.shortcuts} selected={selected ?? ''}
        team={presentation.teamContextId ?? null} colors={morePalette} />}
      <AdminHost session={core.store.session()} entry={adminEntry} language={locale}
        navigation={core.context().navigation} shell={core.adminShell} publish={core.publishAdmin}
        attach={core.attachAdmin} browser={core.slots.browser} />
      {IS_ANDROID && moreOpen && <AndroidMoreSheet tabs={tabs} index={index} palette={morePalette}
        onClose={() => setMoreOpen(false)} onSelect={chooseTab} onOrder={keys => { void core.reorder(keys) }} />}
      {Picker && <Picker core={core} presentation={presentation} locale={locale} open={pickerOpen && signedIn}
        onClose={closePicker} />}
      {Entry && <Entry core={core} presentation={presentation} locale={locale} onCover={setEntering} />}
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { bottom: clearance }]}>
        <ScreenTheme palette={morePalette} locale={locale}>
          {Announcement && announces && <Announcement core={core} locale={locale}
            above={selected === 'channels' && !display.tablet ? NATIVE_CREATION_LANE_CLEARANCE : 0} />}
          <NessieToastHost toast={toast} onDismiss={() => setToast(null)} />
        </ScreenTheme>
      </View>
      <DictationPaletteProvider palette={presentation.chatColors}>
        <NativeDictation />
      </DictationPaletteProvider>
    </>
  )
}

const sameTop = (a: NativeStackTop, b: NativeStackTop): boolean =>
  a.kind === b.kind && a.depth === b.depth && a.bar === b.bar
