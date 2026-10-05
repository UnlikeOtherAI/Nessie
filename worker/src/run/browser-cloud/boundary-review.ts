import type { BrowserObservation } from '@nessie/browser-cloud'

export type BrowserBoundaryReviewInput = {
  title: string; url: string; role: string; name: string; labels: string[]
}
export type BrowserBoundaryReviewer = (input: BrowserBoundaryReviewInput) => Promise<'reads' | 'could_commit'>

/** Bounded page facts only; no run conversation, field values or typed text. */
export const reviewBrowserAction = async (
  observation: BrowserObservation,
  nodeId: number | undefined,
  reviewer: BrowserBoundaryReviewer | undefined,
): Promise<boolean> => {
  if (!reviewer) return false
  const target = observation.nodes.find((node) => node.nodeId === nodeId)
  try {
    return await reviewer({
      title: observation.title, url: observation.url, role: target?.role ?? 'keyboard target',
      name: target?.name ?? '', labels: observation.nodes.slice(0, 12).map((node) => node.name),
    }) === 'reads'
  } catch { return false }
}
