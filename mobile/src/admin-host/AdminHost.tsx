import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as WebBrowser from 'expo-web-browser'
import { nativeAdminPage, presentedAdminAddress } from '@nessie/screen-bar'
import type {
  AdminHostEntry, AdminHostHandle, AdminHostModule, AdminHostServices,
} from '../../../admin/src/pages/admin/native-admin/host/contract'
import type { CoreNavigation, SignedInSession } from '../core/contract'
import { reportMobileFault } from '../lib/error-reporting'
import { setBearer } from './browser/bearer'
import { forgetCookies } from './browser/document'
import { forgetObjectUrls } from './browser/files'
import { setAddress, setShell } from './browser/location'
import { primeStorage, reportStorageFaults, storageScope } from './browser/storage'
import { reportUnavailable } from './browser/unavailable'
import { setNavigatorLanguage, watchWindow } from './browser/window'
import { useOfferedBrowser } from './device-browser'
import { createShellMessages } from './shell-messages'
import { connectFaults } from './stand-ins/error-reporting-client'

export type { AdminHostHandle, AdminHostNotice, AdminHostTeam } from
  '../../../admin/src/pages/admin/native-admin/host/contract'

/** What the app does for a hosted screen besides navigation. */
export type AdminHostShell = Pick<AdminHostServices,
  'meChanged' | 'notice' | 'pictureChanged' | 'renew' | 'sessionRefused' | 'signOut' | 'switchTeam'>

export type AdminHostProps = {
  /** Null when nobody is signed in. A new `generation` drops everything the old session read. */
  session: SignedInSession | null
  /**
   * The open screen, whatever it is. The host runs only while it is an Admin or a settings one. `intent` is
   * the whole address of a visit that came with a one-time part; it runs once, however long it stays here.
   */
  entry: AdminHostEntry | null
  /** One of admin/src/i18n/languages.ts. */
  language: string
  navigation: CoreNavigation
  shell: AdminHostShell
  /** JSON `{ path, revision, screen }`, for the native `adminScreen(owner, value)`. */
  publish(snapshot: string): void
  /** The handle of the open screen, which takes `perform("<revision>:<command>[:payload]")`. */
  attach(handle: AdminHostHandle | null): void
  /** Kelpie on this device, when it can be offered. */
  browser: { open(): Promise<void> } | null
}

let loaded: AdminHostModule | null = null
const load = async (): Promise<AdminHostModule> => {
  loaded ??= (await import('@nessie/admin-host')).default
  return loaded
}

const reportFault = (error: unknown, kind: string): void => {
  if (__DEV__) console.warn(`[admin-host] ${kind}`, error)
  reportMobileFault(kind === 'render' ? 'render_crash' : 'js_unhandled', error)
}

/**
 * Runs the Admin controllers for the native Admin screens. It draws nothing. Mount it once beside the
 * navigation and keep it mounted: it loads the controllers when an Admin address opens and unmounts them
 * when the person leaves, signs out or changes team.
 */
export function AdminHost(props: AdminHostProps) {
  const { entry, session } = props
  const generation = session?.generation
  useEffect(() => {
    if (!generation) return undefined
    return () => {
      loaded?.forget()
      forgetCookies()
      forgetObjectUrls()
    }
  }, [generation])
  if (!session || !entry || nativeAdminPage(presentedAdminAddress(entry.address)) === undefined) return null
  return <HostedAdmin key={session.generation} {...props} entry={entry} session={session} />
}

type HostedProps = AdminHostProps & { entry: NonNullable<AdminHostProps['entry']>; session: SignedInSession }

function HostedAdmin(props: HostedProps) {
  const { attach, entry, language, publish, session } = props
  useOfferedBrowser(props.browser)
  const latest = useRef(props)
  const handle = useRef<AdminHostHandle | null>(null)
  const [admin, setAdmin] = useState<AdminHostModule | null>(null)
  const [visit, setVisit] = useState(0)
  useLayoutEffect(() => {
    latest.current = props
    setAddress(entry.address)
    setNavigatorLanguage(language)
  })
  const services = useMemo(() => createServices(latest), [])

  // The hosted code reads these while it renders, so they are in place before it is.
  const scope = storageScope(session.me)
  useLayoutEffect(() => {
    let current = true
    const messages = createShellMessages({
      consentReturned: url => { handle.current?.consentReturned(url) },
      fault: services.fault,
      reload: () => setVisit(count => count + 1),
    })
    reportUnavailable(error => services.fault(error, 'browser-api'))
    reportStorageFaults(error => services.fault(error, 'storage'))
    connectFaults(services.fault)
    setBearer({ current: () => latest.current.session.token, renew: services.renew })
    setShell({
      open: services.navigate,
      browse: url => {
        WebBrowser.openBrowserAsync(url).catch((error: unknown) => services.fault(error, 'open-browser'))
      },
      post: messages.receive,
      reload: () => setVisit(count => count + 1),
    })
    const stopWatching = watchWindow()
    Promise.all([load(), primeStorage(scope)]).then(([module]) => { if (current) setAdmin(module) },
      (error: unknown) => services.fault(error, 'load'))
    return () => {
      current = false
      messages.retire()
      stopWatching()
      setShell(null)
      setBearer(null)
      connectFaults(null)
    }
  }, [scope, services])

  const attachScreen = useCallback((next: AdminHostHandle | null) => {
    handle.current = next
    attach(next)
  }, [attach])

  if (!admin) return null
  return (
    <admin.AdminHost key={visit} attach={attachScreen} entry={entry} language={language} publish={publish}
      services={services} session={session} />
  )
}

/** One stable object, so a render of the app does not run the controllers' effects again. */
function createServices(latest: { readonly current: HostedProps }): AdminHostServices {
  const renewals = new Map<string, Promise<string | null>>()
  return {
    navigate: (address, intent) => latest.current.navigation.open(address, intent),
    back: () => latest.current.navigation.back(),
    renew: rejected => {
      const { token } = latest.current.session
      if (token !== rejected) return Promise.resolve(token)
      const running = renewals.get(rejected)
        ?? latest.current.shell.renew(rejected).finally(() => renewals.delete(rejected))
      renewals.set(rejected, running)
      return running
    },
    meChanged: me => latest.current.shell.meChanged(me),
    pictureChanged: whose => latest.current.shell.pictureChanged(whose),
    sessionRefused: code => latest.current.shell.sessionRefused(code),
    signOut: () => latest.current.shell.signOut(),
    switchTeam: team => latest.current.shell.switchTeam(team),
    notice: notice => latest.current.shell.notice(notice),
    fault: reportFault,
  }
}
