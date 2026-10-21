import { RouterProvider } from 'react-router-dom'
import { TenantHostGate } from '../layouts/tenant/TenantHostGate'
import { TenantReturnHandoff } from '../layouts/tenant/TenantReturnHandoff'
import { DesktopWindowFrame } from '../layouts/DesktopWindowFrame'
import { router } from '../router'
import { ApiClientProvider } from './ApiClientProvider'
import { AuthSessionProvider } from './AuthSessionProvider'
import { ExternalAuthProvider } from './ExternalAuthProvider'
import { FontScaleProvider } from './FontScaleProvider'
import { FocusModeProvider } from './FocusModeProvider'
import { LocalizationProvider } from './LocalizationProvider'
import { QueryProvider } from './QueryProvider'
import { ShellEnvironmentProvider } from './ShellEnvironmentProvider'
import { ThemeProvider } from './ThemeProvider'

// DesktopWindowFrame wraps the router rather than a layout: on the frameless
// Windows and Linux shells the window controls and the resize border have to
// exist on the sign-in screen too, and every route the shell can land on. It
// renders `children` untouched on macOS and on the web.
export const AppProvider = () => (
  <ShellEnvironmentProvider>
    <QueryProvider>
      <AuthSessionProvider onHandoffConsumed={consumeTenantHandoff}>
        <ExternalAuthProvider>
          <ApiClientProvider>
            <ThemeProvider>
              <LocalizationProvider>
                <FontScaleProvider>
                  <FocusModeProvider>
                    <DesktopWindowFrame>
                      <TenantReturnHandoff />
                      <TenantHostGate>
                        <RouterProvider router={router} />
                      </TenantHostGate>
                    </DesktopWindowFrame>
                  </FocusModeProvider>
                </FontScaleProvider>
              </LocalizationProvider>
            </ThemeProvider>
          </ApiClientProvider>
        </ExternalAuthProvider>
      </AuthSessionProvider>
    </QueryProvider>
  </ShellEnvironmentProvider>
)

const consumeTenantHandoff = (path: string): Promise<void> => router.navigate(path, { replace: true })
