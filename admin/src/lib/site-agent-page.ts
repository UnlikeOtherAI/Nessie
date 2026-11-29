import type { SiteAgentChatInput } from '@nessie/schemas'
import type { SiteAgentResult } from '@nessie/site-agent-browser'

export { siteAgentHostRoots as siteAgentPageRoots } from '@nessie/site-agent-browser'

/** Live Finance exposes its written Help and section navigation to the page assistant. */
export const isPrivateFinanceSiteAgentRoute = (pathname: string): boolean =>
  /^(?:\/finance(?:\/live(?:\/|$)|\/?$)|\/admin\/finance\/?$)/i.test(pathname)

/** The turn owner discards result on epoch change. Never remint refs just returned by page_inspect. */
export const siteAgentRoundObservation = (
  registry: { inspect: (signal?: AbortSignal) => Promise<SiteAgentResult> },
  result: SiteAgentChatInput['result'], signal: AbortSignal,
): Promise<SiteAgentResult> => result?.name === 'page_inspect' && result.status === 'observed'
  ? Promise.resolve(result) : registry.inspect(signal)

export const siteAgentPageEvidence = (snapshot: unknown): { text: string; controlsTruncated: boolean } => {
  if (typeof snapshot !== 'object' || !snapshot) return { text: '', controlsTruncated: true }
  const value = snapshot as { text?: unknown; controls?: unknown }
  const text = typeof value.text === 'string' ? value.text : ''
  const controls: unknown[] = []
  const source = Array.isArray(value.controls) ? value.controls : []
  for (const control of source) {
    if (JSON.stringify([...controls, control]).length > 12_000) break
    controls.push(control)
  }
  const controlsTruncated = controls.length < source.length
  const inventory = `Controls:\n${JSON.stringify({ controls, truncated: controlsTruncated })}\n\nPage:\n`
  return { text: inventory + text.slice(0, Math.max(0, 20_000 - inventory.length)), controlsTruncated }
}

export const siteAgentPageText = (snapshot: unknown): string => siteAgentPageEvidence(snapshot).text
