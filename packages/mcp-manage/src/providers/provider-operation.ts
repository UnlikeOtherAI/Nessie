import { z } from 'zod/v4'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'
import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'

export type ProviderOperation = {
  descriptor: McpToolDescriptor
  call: (args: unknown, connection: FirstPartyCall) => Promise<FirstPartyToolResult>
}

/** Validate the same closed input the agent sees. Only reviewed handlers construct requests. */
export const operation = <S extends z.ZodRawShape>(
  name: string, title: string, description: string, effect: 'read' | 'write', shape: S,
  run: (args: z.infer<z.ZodObject<S>>, connection: FirstPartyCall) => Promise<FirstPartyToolResult>,
): ProviderOperation => {
  const input = z.strictObject(shape)
  const inputSchema = z.toJSONSchema(input)
  delete inputSchema.$schema
  return {
    descriptor: {
      name, title, description, inputSchema,
      annotations: { readOnlyHint: effect === 'read', destructiveHint: effect === 'write', idempotentHint: effect === 'read' },
      meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: effect },
    },
    async call(raw, connection) {
      const parsed = input.safeParse(raw)
      if (!parsed.success) return { success: false, output: 'Invalid input. Check the fields in the tool schema.' }
      return run(parsed.data, connection)
    },
  }
}
