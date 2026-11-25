import { buildChannelMessagePath } from '@nessie/schemas'
import { useEffect, useRef } from 'react'
import { readNativeShellInfo } from '../../lib/native-shell'
import { readTeamContentContext, isCurrentTeamContent } from '../../lib/team-content-context'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { teamsFromMe } from '../../lib/teams'
import { useTeamSelect } from './useTeamSelect'
import { useOpenRoute } from '../../navigation/useOpenRoute'

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const uuidPattern = new RegExp('^' + uuid + '$', 'i')
const room = new RegExp('^/channels/' + uuid + '(?:/threads/' + uuid + '(?:/replies/' + uuid + ')?)?/?$', 'i')
const roomSection = new RegExp('^/channels/' + uuid + '/(?:files|info|search)/?$', 'i')
export function isIphoneChatRoute(path: string) {
  return readNativeShellInfo()?.chatPreview === 2 && (path === '/channels/new' || path === '/threads'
    || path === '/unread-messages' || room.test(path) || roomSection.test(path))
}

const post = (data: object) => {
  (window as Window & { ReactNativeWebView?: { postMessage(s: string): void } })
    .ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:chat-preview', ...data }))
}

// Mounted instead of the phone's React route. The installed app owns the screen,
// its API reads, mutations and stream. The signed-in shell owns renewal and navigation.
export function NativeIphoneChat({ path, close, logout }: {
  path: string; close?: () => void; logout?: () => void
}) {
  const { token, me, refreshAccessToken, sessionMode, listSignedInAccounts, switchAccount } = useAuthSession()
  const { toggleFocusMode, updating } = useFocusMode()
  const open = useOpenRoute()
  const teams = teamsFromMe(me, 'work')
  const { select } = useTeamSelect({ activeTeamId: me?.context.teamId ?? null, onDone: close ?? (() => {}) })
  const current = useRef({ open, close, logout, refreshAccessToken,
    listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating })
  current.current = { open, close, logout, refreshAccessToken,
    listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating }
  const userId = me?.user.id, teamId = me?.context.teamId, organizationId = me?.context.organizationId
  const sendToken = useRef<((token: string) => void) | undefined>(undefined)
  const signedIn = Boolean(token)
  useEffect(() => {
    const scope = readTeamContentContext()
    if (!scope.key || !userId || !teamId || !organizationId || !signedIn) return
    if (readNativeShellInfo()?.chatPreview !== 2) return
    const owner = crypto.randomUUID()
    const retire = () => post({ owner, retire: true })
    const act = (e: Event) => {
      const { open, close, logout, refreshAccessToken, listSignedInAccounts, switchAccount,
        select, teams } = current.current
      const info = (e as CustomEvent<{ owner: string; id: string; value: string }>).detail
      if (!isCurrentTeamContent(scope) || info?.owner !== owner) return
      if (info.id === 'present-message') {
        const [channelId, threadId, rootMessageId, messageId, extra] = info.value.split('/')
        if (!channelId || !threadId || !rootMessageId || !messageId || extra !== undefined) return
        if (![channelId, threadId, rootMessageId, messageId].every(part => uuidPattern.test(part))) return
        void open(buildChannelMessagePath({ channelId, threadId, rootMessageId, messageId }), {
          state: { interfaceChatPresenter: 'web', highlightMessageId: messageId },
        })
        return
      }
      if (info.id === 'accounts' || info.id === 'switch-account') {
        void listSignedInAccounts().then(async accounts => {
          if (!isCurrentTeamContent(scope)) return
          const others = accounts.filter(account => account.user.id !== userId)
          if (info.id === 'accounts') post({ owner, accounts: others.map(({ user }) => ({
            user: { id: user.id, displayName: user.displayName ?? user.email },
          })) })
          else {
            const account = others.find(account => account.user.id === info.value)
            if (account) { await switchAccount(account.slot); close?.(); void open('/channels', { replace: true }) }
          }
        }).catch(() => post({ owner, accounts: [] }))
      }
      if (info.id === 'switch-team') {
        const team = teams.find(t => t.teamId === info.value)
        if (team) void select(team)
      }
      if (info.id === 'focus' && !current.current.updating) current.current.toggleFocusMode()
      if (info.id === 'close') close?.()
      if (info.id === 'logout') { close?.(); logout?.() }
      if (info.id === 'renew' && sessionMode === 'renewable') void refreshAccessToken().catch(retire)
      if (info.id === 'navigate' && /^\/(?!\/)/.test(info.value) && !/[\\\u0000-\u001f]/.test(info.value)) {
        if (path !== '/channels/new') close?.()
        void open(info.value)
      }
    }
    window.addEventListener('nessie:native-chat-navigation', act)
    scope.signal.addEventListener('abort', retire, { once: true })
    sendToken.current = credential => {
      if (isCurrentTeamContent(scope)) post({ owner, path, generation: scope.generation, token: credential,
        userId, organizationId, teamId,
        teams: JSON.stringify(current.current.teams.map(({ teamId: id, label }) => ({ id, label }))) })
    }
    return () => {
      sendToken.current = undefined
      window.removeEventListener('nessie:native-chat-navigation', act)
      scope.signal.removeEventListener('abort', retire)
      retire()
    }
  }, [path, signedIn, userId, teamId, organizationId, sessionMode])
  useEffect(() => {
    if (token) sendToken.current?.(token)
  }, [path, token, userId, teamId, organizationId, sessionMode])
  return null
}
