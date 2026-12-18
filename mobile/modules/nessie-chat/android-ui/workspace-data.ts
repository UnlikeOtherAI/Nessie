import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { parseDevRoute, type DevRoute } from './dev/devRoutes'
import { canonicalizeInboxAddress, parseInboxRoute, type ParsedInboxRoute } from './mail/mailRoutes'
import type { ChatSession } from './session'
import { roomLocation, type RoomTab } from './conversation-sections'

import { label, record, records, string as text, type ChatRecord } from './conversation-model'

export { label, number, record, records, roomThreadPath, string as text, type ChatRecord } from './conversation-model'
export const urlId = (value: unknown): string => encodeURIComponent(text(value))

export type WorkspaceProps = {
  api: ChatSession
  palette: Record<string, string>
  action: (id: string, value?: string) => void
  address?: string
}

export type WorkspaceLocation =
  | { kind: 'channels' | 'account' | 'web' }
  | { kind: 'inbox'; route: ParsedInboxRoute; rawPath: string }
  | { kind: 'dev'; route: DevRoute }
  | { kind: 'creation'; form: 'channel' | 'project' | 'message' }
  | { kind: 'files' | 'info' | 'search'; channelId: string }
  | { kind: 'room'; channelId: string; threadId?: string; rootId?: string; tab?: RoomTab }

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const inspection = new RegExp('^/channels/(' + uuid + ')/(files|info|search)/?$', 'i')

export function workspaceLocation(path: string): WorkspaceLocation {
  switch (path) {
    case '/channels':
    case '/channels-home':
      return { kind: 'channels' }
    case '/account-menu': return { kind: 'account' }
    case '/channels/new': return { kind: 'creation', form: 'message' }
    case '/compose/channel': return { kind: 'creation', form: 'channel' }
    case '/compose/project': return { kind: 'creation', form: 'project' }
  }
  const devRoute = parseDevRoute(path)
  if (devRoute) return { kind: 'dev', route: devRoute }
  const inboxRoute = parseInboxRoute(path)
  if (inboxRoute) {
    return { kind: 'inbox', route: inboxRoute, rawPath: canonicalizeInboxAddress(path) }
  }
  const match = roomLocation(path)
  if (match) return match
  const section = inspection.exec(path)
  if (section) return {
    kind: section[2]!.toLowerCase() as 'files' | 'info' | 'search', channelId: section[1]!.toLowerCase(),
  }
  return { kind: 'web' }
}

export type Directory = {
  me: ChatRecord; channels: ChatRecord[]; agents: ChatRecord[]; people: ChatRecord[]; assistant: ChatRecord
}

export async function readDirectory(
  api: Pick<ChatSession, 'get' | 'userId' | 'teamId' | 'organizationId'>, problemLabel: string,
): Promise<Directory> {
  const [identity, channels, agents, personal, people] = await Promise.all([
    api.get('/api/auth/me'), api.get('/api/v1/messaging/channels'), api.get('/api/v1/agents?scope=all'),
    api.get('/api/v1/messaging/personal-assistant'),
    api.get('/api/v1/identity/users').catch(() => []),
  ])
  const me = record(identity)
  const context = record(me.context)
  if (record(me.user).id !== api.userId || context.teamId !== api.teamId
    || context.organizationId !== api.organizationId) throw new Error(problemLabel)
  const assistant = record(personal)
  const agent = record(assistant.agent)
  const home = record(assistant.channel)
  const rooms = records(channels)
  const roster = records(agents)
  // A separately resolved assistant can have a home outside the ordinary channel listing.
  if (home.id && home.viewerIsMember === true && !rooms.some(room => room.id === home.id)) rooms.push(home)
  return {
    me, channels: rooms, assistant, people: records(people),
    agents: agent.id && !roster.some(item => item.id === agent.id) ? [...roster, agent] : roster,
  }
}

export function roomAgent(directory: Directory, channel: ChatRecord): ChatRecord | undefined {
  if (channel.dashboardId || channel.type !== 'dm' || channel.isGroupDm || !channel.id || channel.dmUserId || channel.otherUserId
    || channel.viewerIsMember === false || channel.archivedAt || channel.deletedAt) return
  const kind = text(channel.systemChannelType)
  if (kind && kind !== 'personal_assistant' && kind !== 'system_agent') return
  const viewer = byId(record(directory.me.user))
  const members = records(channel.members)
  if (members.length > 1 || members.some(member => (text(member.userId) || byId(member)) !== viewer)) return
  // The selected team's directory is authoritative. A system DM's storage team may be hidden.
  const personal = record(directory.assistant.agent)
  const personalRoom = record(directory.assistant.channel).id === channel.id
  if (kind === 'personal_assistant' && (!personalRoom || !personal.id)) return
  const matches = new Map<string, ChatRecord>()
  for (const agent of directory.agents) {
    if (!agent.id || agent.deletedAt) continue
    const bound = Array.isArray(agent.channelIds) && agent.channelIds.includes(channel.id)
    if (bound || agent.homeChannelId === channel.id) {
      matches.set(byId(agent), agent)
    }
  }
  if (personalRoom && personal.id) matches.set(byId(personal), personal)
  return matches.size === 1 ? matches.values().next().value : undefined
}

export function roomPerson(directory: Directory, channel: ChatRecord): ChatRecord | undefined {
  if (channel.type !== 'dm' || channel.isGroupDm || roomAgent(directory, channel)) return undefined
  const targetId = text(channel.otherUserId) || text(channel.dmUserId) || text(channel.recipientId)
  if (targetId) {
    return directory.people.find(person => person.id === targetId) ?? { id: targetId, displayName: label(channel) }
  }
  const meId = byId(record(directory.me.user))
  const members = records(channel.members).filter(member => byId(member) && byId(member) !== meId)
  if (members.length === 1) return members[0]
  const channelName = label(channel)
  const matches = channelName
    ? directory.people.filter(person => (text(person.displayName) || label(person)) === channelName)
    : []
  return matches.length === 1 ? matches[0] : undefined
}

type Page = { rows: ChatRecord[]; cursor: string | null }
type Feed = Page & { path: string | null; loaded: boolean; pending: boolean; problem?: unknown }
const initialFeed = (path: string | null): Feed => ({ path, rows: [], cursor: null, loaded: false, pending: false })

function readPage(value: unknown, envelope: boolean): Page {
  const payload = record(value)
  const meta = envelope ? record(payload.meta) : payload
  return {
    rows: records(envelope ? payload.data : payload.items),
    cursor: meta.hasMore === true ? text(meta.nextCursor) || null : null,
  }
}

export function useWorkspaceFeed(
  api: ChatSession, path: string | null, envelope: boolean, identify: (row: ChatRecord) => string, delay = 0,
) {
  const [feed, setFeed] = useState(() => initialFeed(path))
  const active = useRef<symbol | null>(null)
  const renderedPath = useRef<string | null>(null)
  useLayoutEffect(() => {
    renderedPath.current = path
    return () => { renderedPath.current = null; active.current = null }
  }, [api, path])
  const load = useCallback(async (cursor?: string): Promise<void> => {
    if (!path || renderedPath.current !== path || (cursor && active.current)) return
    const request = Symbol()
    active.current = request
    setFeed(current => ({
      ...(current.path === path ? current : initialFeed(path)), pending: true, problem: undefined,
    }))
    try {
      const target = cursor
        ? path + (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor)
        : path
      const next = readPage(await (envelope ? api.page(target) : api.get(target)), envelope)
      if (active.current !== request) return
      setFeed(current => {
        const entries = new Map<string, ChatRecord>()
        for (const row of [...(cursor ? current.rows : []), ...next.rows]) {
          const key = identify(row)
          if (key) entries.set(key, row)
        }
        return { path, rows: [...entries.values()], cursor: next.cursor, loaded: true, pending: false }
      })
    } catch (problem) {
      if (active.current === request) setFeed(current => ({ ...current, problem, pending: false }))
    } finally {
      if (active.current === request) active.current = null
    }
  }, [api, path, envelope, identify])
  useEffect(() => {
    if (!path) return
    const timer = setTimeout(() => { void load() }, delay)
    return () => { clearTimeout(timer); active.current = null }
  }, [path, load, delay])
  const current = feed.path === path ? feed : initialFeed(path)
  return { ...current, load }
}

export const byId = (row: ChatRecord): string => text(row.id)
export const byChannel = (row: ChatRecord): string => text(row.channelId)
export const byRoot = (row: ChatRecord): string => text(row.rootMessageId)
