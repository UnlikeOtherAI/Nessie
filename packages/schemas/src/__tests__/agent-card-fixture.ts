/** One valid authored card, reused by shape and action boundary tests. */
export const baseSpec = {
  actions: [{ key: 'ok', label: 'OK', style: 'primary' as const, submits: true }],
  blocks: [{ markdown: 'Ship it?', type: 'text' as const }],
  schemaVersion: 1 as const,
  title: 'Deploy hotfix',
}
