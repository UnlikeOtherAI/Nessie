import { createContext, useContext } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'

/**
 * The session's own QueryClient — the one above every `TeamQueryProvider`.
 *
 * Each content generation gets a QueryClient of its own (TeamQueryProvider),
 * which is right for team content and wrong for what is the same whichever
 * team is showing: the address's tenant (`/api/hosts/resolve`) and the
 * organisation summary (`/api/v1/identity/organizations/current`). Read through the inner
 * client, each was fetched a second time beside the shell's own copy. Those
 * hooks read through this one instead, so there is one entry each; a session
 * boundary still clears them (`clearPrivateSessionQueries`).
 */
const SessionQueryClientContext = createContext<QueryClient | null>(null)

export const SessionQueryClientProvider = SessionQueryClientContext.Provider

/** Outside any `TeamQueryProvider` the nearest client already is the session's. */
export const useSessionQueryClient = (): QueryClient => {
  const nearest = useQueryClient()
  return useContext(SessionQueryClientContext) ?? nearest
}
