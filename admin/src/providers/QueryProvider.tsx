import type { PropsWithChildren } from 'react'
import { reportError } from '../lib/error-reporting-client'
import { createQueryClient, QueryProvider as BaseQueryProvider } from '@nessie/client-core'
import { formErrorMessage } from '../facades/forms/form-errors'
import i18n from '../i18n/i18n'
import { errorClaimed } from '../lib/claimed-errors'
import { notifyMutationError } from './ToastProvider'
import { useMemoryWarning } from './native-memory-warning'
import { isReactNativeWebView } from '../lib/native-shell'
import { recoverNativeAdminApiFailure } from '../lib/native-admin-api-recovery'

/**
 * The admin's own `QueryClient`: `@nessie/client-core`'s standard
 * query/mutation defaults, plus a mutation error default that surfaces a
 * failure nobody wired an `onError` for as a toast — 43 of 144
 * mutation-bearing components had no error surface at all before this
 * existed (docs/plans/2026-09-01-content-design-system/overview.md §4.5).
 * `ToastProvider` mounts well below this (`layouts/AdminShellLayout.tsx`,
 * inside the router `QueryProvider` wraps), so the handler goes through the
 * module-level sink `ToastProvider` registers on mount rather than through
 * context.
 */
export const createAdminQueryClient = (canNotify: () => boolean = () => true) => {
  const client = createQueryClient({
    // One tick later than the failure, so a caller that reads its own error
    // (`lib/claimed-errors.ts`) has claimed it first and it is said once.
    onMutationError: (error) => {
      reportError(error, 'mutation')
      window.setTimeout(() => {
        if (!canNotify() || errorClaimed(error)) return
        notifyMutationError(formErrorMessage(error, i18n.t('forms.actionFailed', { ns: 'common' })))
      }, 0)
    },
  })
  // Keep visited screens available independently of their refresh policy.
  client.setDefaultOptions({
    ...client.getDefaultOptions(),
    queries: { ...client.getDefaultOptions().queries, gcTime: (isReactNativeWebView() ? 10 : 30) * 60 * 1000 },
  })
  client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error' && canNotify()) {
      reportError(event.query.state.error, 'query')
      recoverNativeAdminApiFailure(event.query.state.error)
    }
  })

  return client
}

export const adminQueryClient = createAdminQueryClient()

export const QueryProvider = ({ children }: PropsWithChildren) => {
  useMemoryWarning(adminQueryClient)
  return <BaseQueryProvider client={adminQueryClient}>{children}</BaseQueryProvider>
}
