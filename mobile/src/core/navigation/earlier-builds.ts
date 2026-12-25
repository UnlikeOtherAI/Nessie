import AsyncStorage from '@react-native-async-storage/async-storage'
import { nativeKelpie } from '../../../modules/nessie-kelpie'
import { nessieSites, removeEarlierPage } from './earlier-page'

/**
 * What builds with a web page or hosted Admin controllers kept here and nothing reads any more.
 * The tab titles can name the team's projects, so an update does not leave them behind.
 */
const UNREAD = ['nessie.native.theme.v1', 'nessie.native.tabs.v1']
const OLD_ADMIN_HOST_PREFIX = 'nessie.admin-host:'

/** A web engine needs the main thread for a moment to say what it keeps, so the first screens go before it. */
const AFTER_START_MS = 10_000

const forgetLegacyAdminHost = async (): Promise<void> => {
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(OLD_ADMIN_HOST_PREFIX))
  if (keys.length) await AsyncStorage.multiRemove(keys)
}

export const forgetEarlierBuilds = (servers: readonly string[], report: (error: unknown) => void): void => {
  AsyncStorage.multiRemove(UNREAD).catch(report)
  forgetLegacyAdminHost().catch(report)
  const page = nativeKelpie
  if (!page) return
  setTimeout(() => {
    removeEarlierPage(page, AsyncStorage, nessieSites(servers)).catch(report)
  }, AFTER_START_MS)
}
