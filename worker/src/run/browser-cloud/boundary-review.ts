import type { BrowserObservation } from '@nessie/browser-cloud'

export type BrowserBoundaryReviewInput = {
  action?: string; title: string; url: string; role: string; name: string; labels: string[]
}
export type BrowserBoundaryReviewer = (input: BrowserBoundaryReviewInput) => Promise<'reads' | 'could_commit'>

/** Bounded page facts only; no run conversation, field values or typed text. */
export const reviewBrowserAction = async (
  observation: BrowserObservation,
  nodeId: number | undefined,
  reviewer: BrowserBoundaryReviewer | undefined,
  action?: string,
): Promise<boolean> => {
  if (!reviewer) return false
  const target = observation.nodes.find((node) => node.nodeId === nodeId)
  try {
    return await reviewer({
      ...(action ? { action: action.slice(0, 30) } : {}),
      title: observation.title.slice(0, 256), url: observation.url.slice(0, 1024),
      role: (target?.role ?? 'keyboard target').slice(0, 80),
      name: (target?.name ?? '').slice(0, 256),
      labels: observation.nodes.slice(0, 12).map((node) => node.name.slice(0, 120)),
    }) === 'reads'
  } catch { return false }
}

/** Exact bounded facts only: an identically labelled button on a new page is a new decision. */
export const cacheBrowserBoundaryReviewer = (
  reviewer: BrowserBoundaryReviewer | undefined,
): BrowserBoundaryReviewer => {
  const verdicts = new Map<string, Promise<'reads' | 'could_commit'>>()
  return async (page) => {
    if (!reviewer) return 'could_commit'
    const key = JSON.stringify(page)
    let verdict = verdicts.get(key)
    if (!verdict) {
      verdict = reviewer(page).catch(() => 'could_commit' as const)
      verdicts.set(key, verdict)
    }
    return verdict
  }
}
