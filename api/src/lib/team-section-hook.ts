import type { FastifyInstance, FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { allowedTeamSections, isAdminActor, type ConfigurableTeamSection } from '@nessie/schemas'
import { canUseTeamSection, readTeamSectionPolicy } from '@nessie/db'
import { isPersonsOwnSession } from './person-session.js'
import { apiResourceTemplate } from './api-resource.js'
import { sendApiError } from './api.js'
import { guestMayUseRoute, isGuestActor } from './guest-api-access.js'
import { requestAdmissionFactsOf } from '../services/request-admission-cache.js'

// Classify the registered template after routing, including parameterised detail and mutation routes.
const resources: Record<ConfigurableTeamSection, readonly string[]> = {
  comms: ['comms', 'calendar', 'calendars', 'meetings', 'hubspot-sync', 'mail', 'mailbox', 'mailbox-connections',
    'mailbox-shares', 'outbox', 'agent-email', 'site-agents', 'sms', 'newsletter', 'email-media', 'email-signature', 'gmail'],
  finance: ['finance'],
  projects: ['projects', 'board-sources', 'tasks', 'task-sets', 'iterations', 'shared-boards', 'dashboards',
    'dashboard-embeds', 'dashboard-grants', 'dashboard-sources', 'dashboard-widgets', 'goals', 'plans'],
  dev: ['dev', 'deeptest', 't3', 'retained-t3-import', 'executor-sessions', 'executor-workspace-promotions', 'executor-workspace-reviews'],
  admin: ['admin', 'audit-log', 'policy', 'platform-skills', 'recruits', 'agent-store', 'agent-templates',
    'workflow-installations', 'workflows', 'workflow-runs', 'workflow-step-runs', 'v2', 'triggers', 'standing-policies',
    'execution-environment-instances', 'execution-environment-templates', 'execution-leases', 'execution-runners',
    'global-agents', 'integrations', 'inference', 'team-archive', 'agent-portraits', 'super', 'ops', 'platform',
    'local-inference', 'execution-usage-ledger', 'model-subscriptions', 'outcome-jobs'],
  search: ['web-search'],
}
const resourceSections = new Map(Object.entries(resources).flatMap(([section, names]) =>
  names.map(name => [name, section as ConfigurableTeamSection] as const)))

export const sectionForApiRoute = (url: string, method = 'GET') => {
  const template = apiResourceTemplate(url)
  const [, prefix, resource] = template.split('/')
  if (prefix !== 'api') return undefined
  if (resource === 'executors' && /\/(?:coding-sessions?|t3)(?:[-/]|$)/.test(template)) return 'dev'
  if (template === '/api/voice/telephone' || template.startsWith('/api/voice/telephone/')) return 'comms'
  if (template === '/api/search' || template === '/api/thoughts/search') return 'search'
  if (resource === 'agents') {
    const [, , , agentId, capability] = template.split('/')
    if (['mailbox', 'clients-channels', 'email-subscription', 'telephone-voice'].includes(capability ?? '')) return 'comms'
    // Channels and Docs use these identities, availability reads and conversations outside Admin.
    if (method === 'GET' && (!capability && (!agentId || agentId.startsWith(':')
      || ['pinned', 'retired-identities'].includes(agentId)))) return undefined
    if (method === 'GET' && template === '/api/agents/:agentId/conversation-summaries') return undefined
    if (['status', 'availability', 'docs', 'conversations', 'conversation-suggestions'].includes(capability ?? '')) return undefined
    return 'admin'
  }
  if (resource === 'apps' && /\/(?:curation|mandatory-actions)(?:\/|$)/.test(template)) return 'admin'
  if (resource === 'teams' && /\/(?:inference|archive|settings)(?:\/|$)/.test(template)) return 'admin'
  return resourceSections.get(resource ?? '')
}

const denySection = (reply: FastifyReply) => {
  sendApiError(reply, 403, 'TEAM_SECTION_DENIED', 'You do not have access to this section in the selected team.')
  return reply
}

export function registerTeamSectionHook(app: FastifyInstance, prisma: PrismaClient) {
  app.addHook('preHandler', async (request, reply) => {
    const template = request.routeOptions.url ?? ''
    const section = sectionForApiRoute(template, request.method)
    const actor = request.actorContext
    if (!actor || reply.sent) return
    if (!section) {
      return isGuestActor(actor) && !guestMayUseRoute(template, request.method) ? denySection(reply) : undefined
    }
    const admittedFacts = requestAdmissionFactsOf(actor)
    const clientFinance = template.startsWith('/api/v1/finance/clients')
    if (clientFinance) {
      const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
      const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
      if (userId) {
        if (!teamId) return denySection(reply)
        const policy = admittedFacts?.teamId === teamId && admittedFacts.userId === userId
          ? admittedFacts.teamSectionPolicy
          : await readTeamSectionPolicy(prisma, teamId, userId, isGuestActor(actor))
        const allowed = allowedTeamSections(policy)
        if (!allowed.includes(section) || !allowed.includes('comms')) return denySection(reply)
      }
      return
    }
    const sectionAllowed = admittedFacts
      && admittedFacts.teamId === (actor.tenant.teamId ?? actor.actionContext.teamId)
      && admittedFacts.userId === (actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId)
      ? allowedTeamSections(admittedFacts.teamSectionPolicy).includes(section)
      : await canUseTeamSection(prisma, actor, section)
    if (sectionAllowed) return
    if (section === 'admin' && request.method === 'GET' && request.routeOptions.config.directRoomTriggerRead
      && !isAdminActor(actor) && isPersonsOwnSession(request, actor)) {
      request.directRoomTriggersOnly = true
      return
    }
    return denySection(reply)
  })
}
