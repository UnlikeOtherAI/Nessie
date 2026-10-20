export { siteAgentHostRoots as siteAgentPageRoots } from '@nessie/site-agent-browser'

export const siteAgentPageText = (snapshot: unknown): string => {
  if (typeof snapshot !== 'object' || !snapshot) return ''
  const value = snapshot as { text?: unknown; controls?: unknown }
  const text = typeof value.text === 'string' ? value.text : ''
  const controls: unknown[] = []
  const source = Array.isArray(value.controls) ? value.controls : []
  for (const control of source) {
    if (JSON.stringify([...controls, control]).length > 12_000) break
    controls.push(control)
  }
  const inventory = `Controls:\n${JSON.stringify({ controls, truncated: controls.length < source.length })}\n\nPage:\n`
  return inventory + text.slice(0, Math.max(0, 20_000 - inventory.length))
}
