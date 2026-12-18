import { isUoaGuestRole, type AuthorizedActionContext } from '@nessie/schemas'

import { apiResourceTemplate } from './api-resource.js'

/**
 * A guest of the team is an ordinary member with fewer sections
 * (docs/standards/project-guests.md). What belongs to a configurable section is
 * decided there; this lists what a guest also uses in Channels, Documents and
 * Projects, and for their own account. Everything else is the team's own
 * running: its apps, computers, people, billing and records.
 *
 * Listed as what is open, so a resource added later stays closed to guests
 * until somebody puts it here. Each read behind these narrows itself to the
 * person's projects; this list is not what keeps the rest of the team hidden.
 */
const GUEST_RESOURCES = new Set([
  'activity', 'agent-cards', 'agents', 'alerts', 'announcements', 'approvals', 'attachments', 'auth', 'brand',
  'browser-sessions', 'calls', 'channels', 'devices', 'direct-messages', 'disclosure-grants', 'dm',
  'favorites', 'feedback', 'health', 'homepage-region', 'hosts', 'knowledge-base', 'messages', 'news', 'organizations',
  'personal-assistant', 'presence', 'push', 'push-surfaces', 'related', 'runs', 'settings', 'statuses', 'tables',
  'themes', 'threads', 'todos', 'users', 'voice',
])

/** Single routes of a resource that otherwise stays closed, or the other way round. */
const GUEST_ROUTES = new Map<string, boolean>([
  // Pairing a program with their own account; the rest of `mcp` is the team's apps.
  ['/api/mcp/agent-access', true],
  // Pictures, and answering an invitation they were sent.
  ['/api/team/avatar', true],
  ['/api/team/members/:uoaSub/avatar', true],
  ['/api/team/invitations/:inviteId/accept', true],
  ['/api/team/invitations/:inviteId/decline', true],
  // The team switcher, and starting an organisation of their own.
  ['/api/teams/:teamId/avatar', true],
  ['/api/teams/organizations', true],
  // Live updates; posting an event is for the team's workflows.
  ['/api/events/stream', true],
  // The team's telephone lines.
  ['/api/voice/telephone', false],
])

/** Whether a guest may use a route that belongs to no configurable section. */
export const guestMayUseRoute = (url: string, method = 'GET'): boolean => {
  const template = apiResourceTemplate(url)
  if (template === '/api/teams') return method === 'GET'
  if (template === '/api/team/avatar' && method !== 'GET') return false
  for (const [route, open] of GUEST_ROUTES) {
    if (template === route || template.startsWith(`${route}/`)) return open
  }
  const [, prefix, resource = ''] = template.split('/')
  return prefix !== 'api' || GUEST_RESOURCES.has(resource)
}

/** The signed-in person is a guest of the team this session is in, as UnlikeOtherAI says now. */
export const isGuestActor = ({ actionContext }: Pick<AuthorizedActionContext, 'actionContext'>): boolean => {
  const teamId = actionContext.uoaIdentity?.teamId
  return Boolean(teamId && isUoaGuestRole(actionContext.uoaTeamRoles?.[teamId]))
}
