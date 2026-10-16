export type VirtualTranscriptController = {
  scrollToEnd: () => void
  scrollToKey: (key: string) => boolean
}

type Registration = { controller: VirtualTranscriptController; root?: HTMLElement }
const controllers = new WeakMap<HTMLElement, Set<Registration>>()

/** Multiple bounded previews can share one page scroll owner. */
export const virtualTranscriptFor = (element: HTMLElement | null): VirtualTranscriptController | undefined => {
  const registrations = element ? controllers.get(element) : undefined
  if (!registrations?.size) return undefined
  const ordered = () => [...registrations].sort((left, right) => left.root && right.root
    ? left.root.compareDocumentPosition(right.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1 : 0)
  return {
    scrollToEnd: () => ordered().at(-1)?.controller.scrollToEnd(),
    scrollToKey: (key) => ordered().some((entry) => entry.controller.scrollToKey(key)),
  }
}

export const registerVirtualTranscript = (
  element: HTMLElement, controller: VirtualTranscriptController, root?: HTMLElement,
) => {
  const entries = controllers.get(element) ?? new Set<Registration>()
  const entry = { controller, root }
  entries.add(entry)
  controllers.set(element, entries)
  return () => {
    entries.delete(entry)
    if (!entries.size) controllers.delete(element)
  }
}
