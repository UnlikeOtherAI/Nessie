/** What a wide acknowledgement answers: whether it read everything it could. */
export type WideReadResult = { complete: boolean; threadIds: string[] }

/**
 * Asked again while the server stopped at its bound and still read something,
 * a few times at most: a reply the person may not read stays unread on every
 * call, and must not keep the press going.
 */
const WIDE_READ_ROUNDS = 5

export const readUntilComplete = async (call: () => Promise<WideReadResult>): Promise<string[]> => {
  const threadIds = new Set<string>()
  for (let round = 0; round < WIDE_READ_ROUNDS; round += 1) {
    const result = await call()
    for (const threadId of result.threadIds) threadIds.add(threadId)
    if (result.complete || result.threadIds.length === 0) break
  }
  return [...threadIds]
}
