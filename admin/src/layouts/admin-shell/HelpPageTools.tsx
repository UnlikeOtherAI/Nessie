import { useLayoutEffect, useMemo, useRef } from 'react'
import type { NessieHelpResult } from '@nessie/schemas'
import { createHelpPageTools } from '../../facades/nessie-help/page-tools'
import { useSiteAgentCapabilities } from '../../hooks/useSiteAgentCapabilities'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { SHELL_MAIN_ID } from '../../navigation/SkipToContentLink'
import { matchSurface } from '../../navigation/surfaces'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useLocalization } from '../../providers/LocalizationProvider'

/** Publishes Nessie's help and the way to every page as page tools of the content area. */
export const HelpPageTools = () => {
  const api = useApiClient()
  const openRoute = useOpenRoute()
  const { language } = useLocalization()
  const main = useRef<HTMLElement | null>(null)
  const latest = useRef({ api, language, openRoute })
  // The shell swaps its <main> with the layout; this runs before the registration below reads it.
  useNavigationLayout()
  useLayoutEffect(() => {
    main.current = document.getElementById(SHELL_MAIN_ID)
    latest.current = { api, language, openRoute }
  })
  const definitions = useMemo(() => createHelpPageTools({
    read: (query) => latest.current.api.get<NessieHelpResult>(
      `/api/v1/identity/nessie-help?${new URLSearchParams(query).toString()}`),
    language: () => latest.current.language,
    hasPage: (path) => matchSurface(path) !== null,
    open: (path) => { void latest.current.openRoute(path) },
  }), [])
  useSiteAgentCapabilities(main, definitions)
  return null
}
