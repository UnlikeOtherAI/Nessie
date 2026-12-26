import AsyncStorage from '@react-native-async-storage/async-storage'
import { uuid } from 'expo-modules-core'
import { Linking, Platform } from 'react-native'
import { nativeKelpie } from '../../../modules/nessie-kelpie'
import { nessieLiveProgress } from '../../../modules/nessie-live-progress'
import { nessieSecrets, saveSessionLocale } from '../../../modules/nessie-session'
import { appLanguage, chosenLanguage, LANGUAGE_KEY } from '../../i18n/use-native-locale'
import { completeExternalAuth } from '../../lib/external-auth-session'
import { randomBytes } from '../../lib/random-bytes'
import type { CoreService } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { Entrance } from '../sign-in/entrance'
import { AccessWatch } from './access'
import { ActivityFeed } from './activity'
import { Announcements } from './announcements'
import { Assistant } from './assistant'
import { AttentionWatch } from './attention'
import {
  deviceFront, devicePush, deviceZone, forgetPersonHere, forgetSharedHere, openGuides, ringForCall, sendUsage,
  showOnIcon, usageEndpoint, wait,
} from './device'
import {
  SHELL_SLOTS, type AnnouncementProps, type EntryProps, type ShellSlots, type SignedOutProps, type TeamPickerProps,
} from './index'
import { FamilyLookWatch } from './family-look'
import { helpCatalog } from './help-words'
import { KelpieHost } from './kelpie'
import { LanguageKeeper } from './language'
import { deviceTheme } from './look'
import { PageFollow } from './page-follow'
import { PeopleHere } from './people'
import { RecordReader, timeZoneService } from './person'
import { PresenceKeeper } from './presence'
import { PushDevice } from './push'
import { PushSurfaceReporter } from './push-surface'
import { RequiredApps } from './required-apps'
import { SessionWatch } from './session-watch'
import { changeSetting } from './settings'
import { UsageCounter } from './usage'

type Parts = {
  app: 'nessie' | 'family'
  apiOrigin: string
  /** Where the system browser returns a sign-in, on this app's own scheme. */
  callbackUrl: string
  /** Hands the assistant's state to the native screens, as JSON. */
  showAssistant(state: string): void
  report(error: unknown): void
}

export type InstalledShell = {
  slots: ShellSlots
  services: readonly CoreService[]
  /** Hands the core over once it exists. Nothing here runs before that. */
  attach(core: AppCore): void
}

/** What this app puts into the core's slots, and what runs while somebody is signed in. */
export const installShell = ({ app, apiOrigin, callbackUrl, showAssistant, report }: Parts): InstalledShell => {
  if (!nessieSecrets || !saveSessionLocale) throw new Error('This build has nowhere to keep a started sign-in.')
  const theme = deviceTheme(app, report)
  const language = new LanguageKeeper({
    app: appLanguage, saveWithIdentity: saveSessionLocale, waiting: chosenLanguage, report,
  })
  const entrance = new Entrance({
    app, apiOrigin, callbackUrl, report,
    secrets: nessieSecrets,
    random: randomBytes,
    browse: (authorizeUrl, returnUrl, state) => completeExternalAuth(authorizeUrl, returnUrl, state, true),
    // The session has its own credential. A cookie an earlier build's page left here goes nowhere.
    fetch: (url, body) => fetch(url, body
      ? { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body), credentials: 'omit' }
      : { headers: { accept: 'application/json' }, credentials: 'omit' }),
    openBrowser: url => Linking.openURL(url),
    theme: theme.signInTheme, language: () => language.chosen(),
  })
  nessieLiveProgress?.configure(apiOrigin)
  const push = new PushDevice({ source: devicePush, secrets: nessieSecrets, random: randomBytes, wait, report })
  const watching = { front: deviceFront, report }
  const attention = new AttentionWatch({ ...watching, icon: showOnIcon })
  const presence = new PresenceKeeper(watching)
  const surface = new PushSurfaceReporter({ ...watching, clientId: uuid.v4(), feeds: attention })
  const record = new RecordReader(watching)
  const announcements = new Announcements({ ...watching, storage: AsyncStorage })
  const usage = new UsageCounter({
    ...watching, endpoint: usageEndpoint, platform: Platform.OS === 'android' ? 'android' : 'ios',
    storage: AsyncStorage, olderKey: LANGUAGE_KEY, send: sendUsage,
  })
  // A family has no subscription of its own to hold, and nobody requires an app of it.
  const access = app === 'nessie'
    ? new AccessWatch({ ...watching, storage: AsyncStorage, appStore: Platform.OS === 'ios' }) : null
  const billing = access ? [access, new RequiredApps({ ...watching, held: () => access.held() !== null })] : []
  const kept = [
    theme, language, attention, presence, surface, record, announcements, usage, ...billing,
    ...(app === 'family' ? [new FamilyLookWatch(watching)] : []),
  ]
  const people = new PeopleHere({
    storage: AsyncStorage, forgetShared: forgetSharedHere, silence: devicePush.giveUp, report,
    forget: async userId => {
      await access?.forget(userId)
      await forgetPersonHere(userId)
    },
  })
  const ring = ringForCall
  const shared = { app, entrance, report }
  const feed = new ActivityFeed({
    apiOrigin, wait, report,
    socket: (url, events) => {
      const socket = new WebSocket(url)
      socket.onopen = () => events.open()
      socket.onmessage = event => events.message(event.data)
      socket.onclose = () => events.close()
      return socket
    },
  })
  // Nessie Family has no assistant that browses or opens a page.
  const browser = app === 'nessie' && nativeKelpie
    ? new KelpieHost({ native: nativeKelpie, feed, random: randomBytes, wait, report }) : null
  const follow = app === 'nessie' ? new PageFollow(feed) : null
  const assistant = app === 'nessie'
    ? new Assistant({ send: showAssistant, wait, uuid: () => uuid.v4(), helpWords: helpCatalog, report }) : null
  // A family has no coding sessions to wait on.
  const sessions = app === 'nessie' ? new SessionWatch(feed, report) : null

  function SignedOut(props: SignedOutProps) {
    const { SignedOutScreen } = require('../sign-in/screens/SignedOutScreen') as
      typeof import('../sign-in/screens/SignedOutScreen')
    return (
      <SignedOutScreen {...props} {...shared} onLanguage={locale => { language.stage(locale) }}
        onGuides={app === 'nessie' ? () => { openGuides().catch(report) } : undefined} />
    )
  }
  function TeamPicker(props: TeamPickerProps) {
    // iOS keeps TeamPickerSheet mounted while closed so the native sheet dismisses on snapshot clear.
    if (Platform.OS === 'android' && !props.open) return null
    const { TeamPickerScreen } = require('../sign-in/screens/TeamPickerScreen') as
      typeof import('../sign-in/screens/TeamPickerScreen')
    return <TeamPickerScreen {...props} {...shared} />
  }
  function Entry(props: EntryProps) {
    const { EntryOverlay } = require('../sign-in/screens/EntryOverlay') as
      typeof import('../sign-in/screens/EntryOverlay')
    return <EntryOverlay {...props} {...shared} />
  }
  function Announcement(props: AnnouncementProps) {
    const { AnnouncementNotice } = require('./AnnouncementNotice') as typeof import('./AnnouncementNotice')
    return <AnnouncementNotice {...props} announcements={announcements} />
  }

  return {
    attach: core => {
      people.attach(core)
      entrance.attach(core)
      for (const part of kept) part.attach(core)
      follow?.attach(core)
      assistant?.attach(core)
      sessions?.attach(core)
      browser?.attach({
        showAccounts: () => core.navigation.open('/settings/accounts'),
        signOut: () => core.signOut(),
        signOutFailed: () => core.adminShell.notice({ title: core.navigation.copy().browser.signOutFailed, body: '' }),
      })
    },
    services: [
      ...kept.map(part => part.service), entrance.service, push.service, timeZoneService({ deviceZone, report }),
      ...(browser ? [browser.service] : []), ...(follow ? [follow.service] : []),
      ...(assistant ? [assistant.service] : []),
      ...(sessions ? [sessions.service] : []),
    ],
    slots: {
      ...SHELL_SLOTS,
      SignedOut, TeamPicker, Entry, Announcement, access, browser, sent: follow?.remember ?? null,
      assistant: assistant?.receive ?? null, helpTopic: assistant?.nameHelp ?? null,
      enter: (_core, address) => entrance.enter(address),
      reauthorise: (_core, choice, address) => entrance.reauthorise(choice, address),
      signInReturned: (_core, url) => { entrance.flow.finish(url).catch(report) },
      change: (core, setting, value) => { changeSetting(core, language, setting, value, report).catch(report) },
      openCall: ring && ((_core, { id, channel }) => ring(id, channel)),
      beforeSignOut: core => push.remove(core.request),
      forgetPerson: people.left,
    },
  }
}
