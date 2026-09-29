/** The policy default of one projected connector operation, before run scope. */
export const mcpToolPolicyDefault = (metadata: unknown, scopeKey?: string): {
  allowMode: boolean
  defaultEnabled: boolean
} => {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown> : {}
  const explicit = record['requiresExplicitGrant'] === true
  // A user install reaches only its owner’s runs. Its explicit-grant
  // projection flag does not impose an agent grant in those runs.
  const personal = scopeKey?.split(':')[2] === 'user'
  return { allowMode: explicit && !personal, defaultEnabled: !explicit || personal }
}
