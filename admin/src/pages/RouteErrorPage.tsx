import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom'

import {
  handleStaleBuildFailure, isStaleBuildError, isStaleBuildReloadPending,
} from '../lib/build-freshness'
import { reportAdminFault } from '../lib/error-reporting-client'

/**
 * The router's error screen. Without it React Router drew its own developer
 * page ("Unexpected Application Error! … Hey developer"), which is what a tab
 * left open across a deploy showed on its first new screen.
 *
 * Imported eagerly: a lazily loaded error screen would be missing from the
 * same stale build it has to explain.
 */
export const RouteErrorPage = () => {
  const { t } = useTranslation('shell')
  const error = useRouteError()
  const staleBuild = isStaleBuildReloadPending() || isStaleBuildError(error)
  const [reloading, setReloading] = useState(() => staleBuild && isStaleBuildReloadPending())

  // The preload event usually starts the reload first; this covers an import
  // that failed without it.
  useLayoutEffect(() => {
    if (staleBuild) {
      setReloading(handleStaleBuildFailure(error))
      return
    }
    const statusCode = isRouteErrorResponse(error) ? error.status : undefined
    reportAdminFault(error, 'router', { faultCode: 'route_error', statusCode })
  }, [error, staleBuild])

  const title = staleBuild ? t('routeError.updatedTitle') : t('routeError.title')
  const description = staleBuild
    ? reloading ? t('routeError.updatingDescription') : t('routeError.updatedDescription')
    : t('routeError.description')

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <section
        className={[
          'admin-card flex w-full max-w-md flex-col items-center gap-4',
          'px-8 py-10 text-center',
        ].join(' ')}
      >
        <h1 className="text-2xl font-semibold text-[color:var(--tx)]">{title}</h1>
        <p className="text-sm text-[color:var(--tx2)]" role={reloading ? 'status' : undefined}>
          {description}
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {staleBuild ? null : (
            <Link className="admin-button admin-button-secondary" to="/channels">
              {t('notFound.backToChannels')}
            </Link>
          )}
          <button
            className="admin-button admin-button-primary"
            disabled={reloading}
            onClick={() => window.location.reload()}
            type="button"
          >
            {t('routeError.reload')}
          </button>
        </div>
      </section>
    </main>
  )
}
