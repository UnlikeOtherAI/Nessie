import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

/**
 * What the design store's and the brand panel's page tools share (docs/site-agent-toolbox.md):
 * a typed refusal, an object schema, and an observation lease that every
 * write consumes and any change to what is on screen retires.
 */

export const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required,
})
export const refSchema = { type: 'string', minLength: 1, maxLength: 80 }

class PageToolRefusal extends Error { constructor(readonly code: string) { super(code) } }
export const refuse = (code: string): never => { throw new PageToolRefusal(code) }

/** One observation at a time: issued by inspect, valid while the screen it saw is unchanged. */
export const observationLease = <Refs>(prefix: string, version: () => string) => {
  let current: { id: string; refs: Refs; version: string } | null = null
  return {
    issue: (refs: Refs): string => {
      current = { id: crypto.randomUUID(), refs, version: version() }
      return current.id
    },
    check: (input: Record<string, unknown>): Refs => {
      if (!current || input.observation !== current.id || current.version !== version()) {
        refuse(`${prefix}_observation_expired`)
      }
      return current!.refs
    },
    clear: () => { current = null },
  }
}

/**
 * A capability whose callback validates its own input, refuses while the
 * owner is gone, holds its lease when it is not inspect, and answers a
 * refusal as data rather than an error.
 */
export const pageTool = ({ execute, description, inspect = false, lease, name, prefix, ready, schema, write }: {
  description: string
  execute: (input: Record<string, unknown>) => unknown
  inspect?: boolean
  lease: { check: (input: Record<string, unknown>) => unknown }
  name: string
  prefix: string
  ready: () => void
  schema: Record<string, unknown>
  write: boolean
}): SiteAgentCapabilityDefinition => ({
  name: `${prefix}_${name}`, description, inputSchema: schema,
  annotations: { readOnlyHint: !write, untrustedContentHint: true, consequentialHint: write },
  execute: async (input, { signal }) => {
    try {
      if (signal.aborted) refuse(`${prefix}_cancelled`)
      if (!validateSiteAgentCapabilityInput(schema, input)) refuse(`${prefix}_invalid_arguments`)
      ready()
      if (!inspect) lease.check(input)
      return await execute(input)
    } catch (error) {
      if (error instanceof PageToolRefusal) return { status: 'refused', reason: error.code }
      throw error
    }
  },
})

/** A state change a click would make, committed and painted before the tool answers. */
export const painted = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
