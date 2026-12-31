/**
 * How a call from another product names its caller.
 *
 * It stands where a paired program's credential id stands (`actionContext.agentCredentialId`),
 * because the two are the same fact to everything downstream: the person is the actor, and they are
 * not at the screen. Every check that keeps a program out of what only the person may do therefore
 * keeps a product out too, without knowing that products exist. The prefix is no credential row's id.
 */
const PREFIX = 'product:'

export const productCallerId = (product: string): string => `${PREFIX}${product}`

/** The product behind a caller id, or null when it is a paired program's credential. */
export const productOfCaller = (callerId: string | undefined): string | null =>
  callerId?.startsWith(PREFIX) ? callerId.slice(PREFIX.length) : null
