/** The policy default of one projected connector operation, before run scope. */
export const mcpToolPolicyDefault = (metadata: unknown): {
  allowMode: boolean
  defaultEnabled: boolean
} => {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown> : {}
  const explicit = record['requiresExplicitGrant'] === true
  return { allowMode: explicit, defaultEnabled: !explicit }
}
