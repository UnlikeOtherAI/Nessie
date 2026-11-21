import { NativeKelpieBridge } from '../bridges/NativeKelpieBridge';
import { Outlet, useLocation } from 'react-router-dom'
import { ExternalAuthRouterBridge } from '../bridges/ExternalAuthRouterBridge';
import { DirectDesktopUpdatePrompt } from '../bridges/DirectDesktopUpdatePrompt';
import { NativeAdminUpdatePrompt } from '../components/shared/NativeAdminUpdatePrompt';
import { IncomingCallProvider } from '../providers/IncomingCallProvider';
import { NativeShellBridge } from '../bridges/NativeShellBridge';
import { ShakeFeedbackProvider } from '../providers/ShakeFeedbackContext';
import { TenantReturnHandoff } from './tenant/TenantReturnHandoff';
import { ProductUsageProvider } from '../providers/ProductUsageProvider';
import { isSharedDocumentLocation } from '../lib/shared-document-location'
import { LocalBackProvider } from '../navigation/LocalBackContext'

// Wraps every route (including /login and /bootstrap) so the native shell bridge
// reports the route on all screens — the native tab bar needs to know when the
// app is on the auth gate to hide itself.
export const RootLayout = () => {
  const { pathname } = useLocation()
  if (isSharedDocumentLocation(pathname)) return <LocalBackProvider><Outlet /></LocalBackProvider>
  return (
  <ProductUsageProvider>
  <ShakeFeedbackProvider>
    <IncomingCallProvider>
      <NativeShellBridge />
      <NativeKelpieBridge />
      <ExternalAuthRouterBridge />
      <TenantReturnHandoff>
        <DirectDesktopUpdatePrompt />
        <NativeAdminUpdatePrompt />
        <Outlet />
      </TenantReturnHandoff>
    </IncomingCallProvider>
  </ShakeFeedbackProvider>
  </ProductUsageProvider>
  )
}
