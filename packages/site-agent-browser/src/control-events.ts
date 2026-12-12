const ownEvents = new WeakSet<Event>()

/** An owned setter can update sibling fields without pretending that later human input is part of its dispatch. */
export const dispatchSiteAgentEvent = (element: Element, event: Event): void => {
  ownEvents.add(event)
  element.dispatchEvent(event)
}
export const isSiteAgentEvent = (event: Event): boolean => ownEvents.has(event)
