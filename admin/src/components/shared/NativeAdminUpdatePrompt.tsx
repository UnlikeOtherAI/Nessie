import { lazy, Suspense, useSyncExternalStore } from 'react'
import { nativeAdminUpdateSnapshot, subscribeNativeAdminUpdate } from '../../lib/native-admin-cache'

const NativeAdminUpdateDialog = lazy(() =>
  import('./NativeAdminUpdateDialog').then((module) => ({ default: module.NativeAdminUpdateDialog })))

/** One decision for the cached web release, shared by every native wrapper. */
export const NativeAdminUpdatePrompt = () => {
  const update = useSyncExternalStore(subscribeNativeAdminUpdate, nativeAdminUpdateSnapshot, nativeAdminUpdateSnapshot)
  return update.release ? (
    <Suspense fallback={null}>
      <NativeAdminUpdateDialog key={update.release.version} update={update} />
    </Suspense>
  ) : null
}
