import { AgentPackageKeySchema } from '@nessie/schemas'
import { AgentPackageSchema, type AgentTemplateDetail } from '@nessie/schemas/agent-packages'
import {
  AgentPackageError,
  AgentStoreError,
  AgentTemplateError,
  checkAgentTemplate,
  importAgentTemplate,
  listAgentTemplates,
  readAgentTemplate,
} from '@nessie/team-admin'
import { z, ZodError } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const EXPORT_MAX_CHARS = 400_000
const key = AgentPackageKeySchema.describe('A template key from nessie_agent_template_get.')

const present = (detail: AgentTemplateDetail) => ({
  key: detail.key,
  origin: detail.origin,
  offeredToTeams: detail.live,
  publishedVersion: detail.publishedNumber,
  revision: detail.revision,
  hasUnpublishedChanges: detail.hasUnpublishedChanges,
  safetyCheck: detail.check
    ? { state: detail.check.state, findings: detail.check.units.filter((unit) => unit.state !== 'clean') }
    : null,
  skills: detail.skills,
  page: `/admin/advanced/agent-templates/${detail.key}`,
})

const templatesCall = async <T>(
  context: McpToolContext,
  required: 'agents_read' | 'agents_write',
  work: () => Promise<T>,
) => {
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
    if (error instanceof AgentStoreError) {
      const details = typeof error.details === 'object' && error.details !== null ? error.details : {}
      return { code: error.code, error: error.message, ...details }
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

const TemplateWriteAction = z.enum(['save', 'check'])

export const agentTemplateTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_template_get', title: 'List or read agent templates', effect: 'read',
    description: 'For platform super users. Omit `key` to list every agent template Nessie offers teams; pass `key` '
      + 'to read one template’s working copy package, offered package and safety check state.',
    inputSchema: { key: key.optional() },
    run: (context, input) => templatesCall(context, 'agents_read', async () => {
      if (input.key === undefined) {
        return listAgentTemplates(context.prisma, context.actorContext)
      }
      const detail = await readAgentTemplate(context.prisma, context.actorContext, key.parse(input.key))
      return { ...present(detail), package: detail.draft, offeredPackage: detail.livePackage }
    }),
  },
  {
    name: 'nessie_agent_template_write', title: 'Save or re-check an agent template', effect: 'write',
    description: 'For platform super users. `action`: save (with `package`) saves a working copy and starts its '
      + 'safety check; `action`: check (with `key`) re-runs an unfinished safety check.',
    inputSchema: {
      action: TemplateWriteAction,
      package: AgentPackageSchema.optional().describe('For save: the whole package from nessie_agent_template_get.'),
      key: key.optional(),
    },
    run: (context, input) => templatesCall(context, 'agents_write', async () => {
      const action = TemplateWriteAction.parse(input.action)
      if (action === 'save') {
        if (!context.fileService) return { code: 'AGENTS_UNAVAILABLE', error: 'Templates cannot be saved here.' }
        const saved = await importAgentTemplate(context.prisma, { files: context.fileService }, context.actorContext,
          { package: AgentPackageSchema.parse(input.package) })
        return present(saved.detail)
      }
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
  {
    name: 'nessie_agent_package_export', title: 'Read an agent as a package', effect: 'read',
    description: 'One of the team\'s own agents, with every sub-agent it hands work to, as a package: each '
      + 'agent\'s instructions, settings, tools, documents and checklists, what has to be connected before it '
      + 'works elsewhere (install), and what the lead goes through with whoever adds it, schedules included '
      + '(afterImport). It holds no memory, conversation, record, credential or person. For an agent you may '
      + 'change. A platform super user can send the package to nessie_agent_template_write.',
    inputSchema: { agentId: z.string().uuid().describe('The agent to read, from nessie_agent_list.') },
    run: (context, input) => templatesCall(context, 'agents_read', async () => {
      if (!context.agents) return { code: 'AGENTS_UNAVAILABLE', error: 'Agents cannot be read here.' }
      const exported = await context.agents.exportPackage(context.actorContext, z.string().uuid().parse(input.agentId))
      const { fileName, ...summary } = exported.summary
      if (JSON.stringify(exported.package).length > EXPORT_MAX_CHARS) {
        return {
          ...summary, code: 'AGENT_PACKAGE_TOO_LARGE',
          error: `This package is too large to return here. A person can download ${fileName} from the agent's page.`,
        }
      }
      return { ...summary, package: exported.package }
    }),
  },
]
