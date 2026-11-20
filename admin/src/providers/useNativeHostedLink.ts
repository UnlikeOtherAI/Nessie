import { useCallback, useEffect, useRef, useState } from 'react'
import { parseNativeHostedLink } from '@nessie/schemas/native-hosted-link'
import { createSessionReadClient, renewExpiredBearer } from '../lib/api-client'
import { nativeConsentApp } from '../lib/native-consent-return'
import { tenantTeamQuery } from '../lib/team-path'
import type { TenantTeam } from '../lib/tenant-host'
import { tenantTeamSwitchNeeded } from '../lib/tenant-team-switch'
import { useAuthSession } from './AuthSessionProvider'

export const useNativeHostedLink = (navigate: (path: string) => void, unavailable: () => void) => {
  const auth = useAuthSession()
  const [pending, setPending] = useState<{ url: string } | null>(null)
  const latest = useRef<typeof pending>(null)
  const opening = useRef(false)
  const receive = useCallback((url: string): boolean => {
    if (!parseNativeHostedLink(url, nativeConsentApp())) return false
    if (latest.current?.url !== url) {
      latest.current = { url }
      setPending(latest.current)
    }
    return true
  }, [])
  const {
    admission, me, readCurrentAccountSlot, readCurrentSessionScope, readCurrentUserId,
    refreshAccessToken, sessionMode, sessionState, startupSettled, switchUoaTeam, token,
  } = auth

  useEffect(() => {
    if (!pending || opening.current || sessionState !== 'authenticated' || startupSettled === false || !me) return
    const link = parseNativeHostedLink(pending.url, nativeConsentApp())
    if (!link) return
    opening.current = true
    const scope = readCurrentSessionScope()
    const account = readCurrentAccountSlot()
    const stillRequested = () => latest.current === pending
      && readCurrentUserId() === me.user.id && readCurrentAccountSlot() === account
    const open = async () => {
      if ('host' in link) {
        const renew = () => refreshAccessToken({ mode: sessionMode, token })
        const client = createSessionReadClient(token, renew, admission, renewExpiredBearer(sessionMode, renew))
        const { team } = await client.get<{ team: TenantTeam | null }>(tenantTeamQuery(link.host, link.team))
        if (!stillRequested() || scope !== readCurrentSessionScope()) return
        if (!team) { unavailable(); return }
        if (tenantTeamSwitchNeeded(me, team)) {
          const applied = await switchUoaTeam({ organizationId: team.externalOrgId, teamId: team.externalTeamId })
          if (tenantTeamSwitchNeeded(applied.me, team)) { if (stillRequested()) unavailable(); return }
        }
      }
      if (stillRequested()) navigate(link.path)
    }
    void open().catch(() => { if (stillRequested()) unavailable() }).finally(() => {
      opening.current = false
      latest.current = latest.current && latest.current !== pending ? { ...latest.current } : null
      setPending(latest.current)
    })
  }, [admission, me, navigate, pending, readCurrentAccountSlot, readCurrentSessionScope, readCurrentUserId,
    refreshAccessToken, sessionMode, sessionState, startupSettled, switchUoaTeam, token, unavailable])

  return receive
}
