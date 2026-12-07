import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const msRead = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, safe: true })

export const msWrite = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe' | 'requiresApproval'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, requiresApproval: true, safe: false })

export const msAddressList = (description: string) => ({
  type: 'array' as const,
  items: { type: 'string' as const },
  description,
})

export const msTextRange = {
  offset: { type: 'number', description: 'Character offset to continue a long file from (default 0).' },
  limit: { type: 'number', description: 'Characters to return (1–12000, default 8000).' },
}

export const msMaxResults = (fallback: number, max: number) => ({
  type: 'number' as const,
  description: `How many to return (1–${max}, default ${fallback}).`,
})
