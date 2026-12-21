import { workflowCommands, type WorkflowCommandName } from '@nessie/schemas'
import { workflowCommand } from '@nessie/team-admin'
import type { McpToolDefinition } from '../tool-context.js'
import { requireScope } from '../scopes.js'

export const workflowV2Tools: McpToolDefinition[] =
  (Object.keys(workflowCommands) as WorkflowCommandName[]).map(name => {
    const { title, schema, write } = workflowCommands[name]
    const requiredScope = write ? 'boards_write' : 'boards_read'
    return {
      name, title, description: title, requiredScope, strictInput: true, inputSchema: schema.shape,
      effect: write ? 'write' : 'read',
      async run(context, args) {
        requireScope(context.scopes, requiredScope)
        return workflowCommand(context.prisma, context.actorContext, name, args, () => {})
      },
    }
  })
