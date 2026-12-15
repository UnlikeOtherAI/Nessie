import { canonicalizeIpIdentity } from '../../rate-limit-identity.js'

/*
 * How many events waits one API replica holds open
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes"). A wait reads
 * the store every 1.5 s for up to 25 s, and anyone who can load a widget can
 * open one, so a replica holds at most three for one conversation (a
 * visitor's tabs) and thirty for one client address (an IPv6 /64). One more
 * is answered `429` with a short `Retry-After`; the widget rests and asks
 * again, so a visitor sees nothing. A wait of 0 holds nothing and is never
 * counted. These are a replica's own connections, so they are counted in the
 * replica, not in the shared store.
 */

export const WEBSITE_CHAT_HELD_POLLS = { perConversation: 3, perAddress: 30, retryAfterSeconds: 5 } as const

export type HeldPolls = {
  /** Holds one wait, or answers null when either bound is reached; the release is safe to call twice. */
  hold(input: { conversationId: string; ip: string }): (() => void) | null
}

export const createHeldPolls = (
  limits: { perConversation: number; perAddress: number } = WEBSITE_CHAT_HELD_POLLS,
): HeldPolls => {
  const byConversation = new Map<string, number>()
  const byAddress = new Map<string, number>()
  const add = (counts: Map<string, number>, key: string, by: number): void => {
    const next = (counts.get(key) ?? 0) + by
    if (next > 0) counts.set(key, next)
    else counts.delete(key)
  }
  return {
    hold: ({ conversationId, ip }) => {
      const address = canonicalizeIpIdentity(ip)
      if ((byConversation.get(conversationId) ?? 0) >= limits.perConversation
        || (byAddress.get(address) ?? 0) >= limits.perAddress) return null
      add(byConversation, conversationId, 1)
      add(byAddress, address, 1)
      let released = false
      return () => {
        if (released) return
        released = true
        add(byConversation, conversationId, -1)
        add(byAddress, address, -1)
      }
    },
  }
}
