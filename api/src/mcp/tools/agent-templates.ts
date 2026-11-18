import { AgentPackageKeySchema, AgentPackageSchema, type AgentTemplateDetail } from '@nessie/schemas'
import {
  AgentPackageError,
  AgentTemplateError,
  checkAgentTemplate,
  importAgentTemplate,
  listAgentTemplates,
  readAgentTemplate,
} from '@nessie/team-admin'
import { ZodError } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/*
 * Agent templates, as tools (docs/standards/agent-templates.md → "From a
 * connected program"). Each calls the function the Agent templates page
 * calls, as the person the credential names, and each of those functions
 * re-reads that person's platform superuser flag: anybody else is refused
 * whatever the credential carries. A program reads templates and writes a
 * working copy, whose safety check then starts by itself. Publishing,
 * withdrawing and discarding are a person's presses in the admin and have no
 * tool, as publishing a document has none.
 */

const key = AgentPackageKeySchema.describe('A template key from nessie_agent_template_list.')

/** What a program needs to know about a template after reading or writing it. */
const present = (detail: AgentTemplateDetail) => ({
  key: detail.key,
  origin: detail.origin,
  offeredToTeams: detail.live,
  publishedVersion: detail.publishedNumber,
  revision: detail.revision,
  hasUnpublishedChanges: detail.hasUnpublishedChanges,
  // `clean` is the only state a person can publish from.
  safetyCheck: detail.check
    ? { state: detail.check.state, findings: detail.check.units.filter((unit) => unit.state !== 'clean') }
    : null,
  skills: detail.skills,
  page: `/admin/advanced/agent-templates/${detail.key}`,
})

const templatesCall = async <T>(context: McpToolContext, required: 'agents_read' | 'agents_write',
  work: () => Promise<T>) => {
  requireScope(context.scopes, required)
  try {
    return await work()
  } catch (error) {
    if (error instanceof AgentTemplateError) {
      return { code: error.code, error: error.message, ...(error.problems.length ? { problems: error.problems } : {}) }
    }
    if (error instanceof AgentPackageError) {
      return { code: 'AGENT_PACKAGE_INVALID', error: error.message, problems: error.problems }
    }
    if (error instanceof ZodError) {
      return {
        code: 'AGENT_PACKAGE_INVALID', error: 'The package is not valid.',
        problems: error.issues.map((issue) => (issue.path.length ? `${issue.path.join('.')}: ` : '') + issue.message),
      }
    }
    throw error
  }
}

export const agentTemplateTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_template_list', title: 'List agent templates', effect: 'read',
    description: 'For platform super users. The agents Nessie offers every team: the ones hired from the Agent '
      + 'Store and the ready-made sub-agents. Each says where it is offered, how many agents it brings, whether '
      + 'teams get the version that ships with Nessie or one published here, and whether it has changes waiting.',
    inputSchema: {},
    run: (context) => templatesCall(context, 'agents_read',
      () => listAgentTemplates(context.prisma, context.actorContext)),
  },
  {
    name: 'nessie_agent_template_get', title: 'Read an agent template', effect: 'read',
    description: 'For platform super users. One template\'s working copy as a package: its lead agent, every '
      + 'sub-agent with its instructions, personality, tools and model level, and who hands work to whom. Also '
      + 'what teams are offered now and the state of the safety check. Change the package and send it back '
      + 'with nessie_agent_template_save.',
    inputSchema: { key },
    run: (context, input) => templatesCall(context, 'agents_read', async () => {
      const detail = await readAgentTemplate(context.prisma, context.actorContext, key.parse(input.key))
      return { ...present(detail), package: detail.draft, offeredPackage: detail.livePackage }
    }),
  },
  {
    name: 'nessie_agent_template_save', title: 'Save an agent template', effect: 'write',
    description: 'For platform super users. Save a whole package as the working copy of the template its key '
      + 'names; a new key makes a new template. The safety check of what you sent starts by itself: read the '
      + 'template again to see its result. Teams are offered nothing new until a person opens the template in '
      + 'the admin and presses Publish. No package can grant a tool that needs a person\'s grant, name a person '
      + 'or a team, or carry a credential.',
    inputSchema: {
      package: AgentPackageSchema.describe('The whole package, as nessie_agent_template_get returns it.'),
    },
    run: (context, input) => templatesCall(context, 'agents_write', async () =>
      present(await importAgentTemplate(context.prisma, context.actorContext,
        AgentPackageSchema.parse(input.package)))),
  },
  {
    name: 'nessie_agent_template_check', title: 'Check an agent template', effect: 'write',
    description: 'For platform super users. Ask again for the safety check of a template\'s working copy, when '
      + 'its last check could not finish. A check that found something is settled by changing the package.',
    inputSchema: { key },
    run: (context, input) => templatesCall(context, 'agents_write', async () => {
      const templateKey = key.parse(input.key)
      const detail = await readAgentTemplate(context.prisma, context.actorContext, templateKey)
      if (detail.revision === 0) {
        return {
          code: 'AGENT_TEMPLATE_NOT_CHANGED',
          error: 'This template ships with Nessie and has no working copy to check.',
        }
      }
      return present(await checkAgentTemplate(context.prisma, context.actorContext, templateKey, detail.revision))
    }),
  },
]
