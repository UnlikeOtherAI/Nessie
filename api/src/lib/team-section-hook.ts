import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { ConfigurableTeamSection } from '@nessie/schemas'
import { canUseTeamSection } from '@nessie/team-admin'
import { sendApiError } from './api.js'

// Classify the registered template after routing, including parameterised detail and mutation routes.
const resources: Record<ConfigurableTeamSection, readonly string[]> = {
  comms: ['comms', 'calendar', 'calendars', 'meetings', 'hubspot-sync', 'mail', 'mailbox', 'mailbox-connections',
    'mailbox-shares', 'outbox', 'agent-email', 'calls', 'site-agents', 'sms', 'newsletter', 'email-media', 'email-signature', 'gmail'],
  finance: ['finance'],
  projects: ['projects', 'board-sources', 'tasks', 'task-sets', 'iterations', 'shared-boards', 'dashboards',
    'dashboard-embeds', 'dashboard-grants', 'dashboard-sources', 'dashboard-widgets', 'goals', 'plans'],
  dev: ['dev', 't3', 'retained-t3-import', 'executor-sessions', 'executor-workspace-promotions', 'executor-workspace-reviews'],
  admin: ['admin', 'audit-log', 'policy', 'platform-skills', 'recruits', 'agent-store', 'agent-templates',
    'workflow-installations', 'workflows', 'workflow-runs', 'workflow-step-runs', 'triggers', 'standing-policies',
    'super', 'ops', 'platform', 'local-inference', 'execution-usage-ledger', 'model-subscriptions', 'outcome-jobs'],
  search: ['web-search'],
}
const resourceSections = new Map(Object.entries(resources).flatMap(([section, names]) =>
  names.map(name => [name, section as ConfigurableTeamSection] as const)))

export const sectionForApiRoute = (template: string) => {
  const [, prefix, resource] = template.split('/')
  if (prefix !== 'api') return undefined
  if (resource === 'executors' && /\/(?:coding-sessions?|t3)(?:[-/]|$)/.test(template)) return 'dev'
  if (resource === 'agents' && /\/(?:mailbox|clients-channels)(?:\/|$)/.test(template)) return 'comms'
  return resourceSections.get(resource ?? '')
}

export function registerTeamSectionHook(app: FastifyInstance, prisma: PrismaClient) {
  app.addHook('preHandler', async (request, reply) => {
    const section = sectionForApiRoute(request.routeOptions.url ?? '')
    const actor = request.actorContext
    if (!section || !actor || reply.sent) return
    if (!await canUseTeamSection(prisma, actor, section)) {
      sendApiError(reply, 403, 'TEAM_SECTION_DENIED', 'You do not have access to this section in the selected team.')
      return reply
    }
  })
}
