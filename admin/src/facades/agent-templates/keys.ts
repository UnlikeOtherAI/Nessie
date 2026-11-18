// Agent template cache keys. The rules every keys.ts answers to — a family
// root that prefixes its members, and no key spelled as a literal at a call
// site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const agentTemplatesRoot = ['agent-templates'] as const

export const agentTemplateKeys = {
  all: agentTemplatesRoot,
  // Every template Nessie offers, as a platform superuser manages them.
  list: [...agentTemplatesRoot, 'list'] as const,
  // One template: its working copy, what teams are offered and its safety check.
  agentPackage: (agentId: string) => ['agent-templates', 'agent-package', agentId] as const,
  detail: (key?: string) => [...agentTemplatesRoot, 'detail', key ?? null] as const,
}
