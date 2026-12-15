/**
 * One-on-one rooms (docs/standards/reply-threads.md → "One-on-one rooms").
 *
 * A room whose only person is the one talking has nobody else to address, and
 * when it also has exactly one agent every message is that agent's. Keyed on
 * structure alone — the channel's type, its member count, its agent bindings —
 * never on what a message says. Shared because the worker's orchestrator and
 * the API's send path (a typed reply answering a waiting card) must agree on
 * what such a room is; two definitions would drift.
 */

/** A DM whose only member is the person talking. */
export const isSinglePersonRoom = (channel: { type: string; memberCount: number }): boolean =>
  channel.type === 'dm' && channel.memberCount === 1

/**
 * A single-person room with exactly one agent. An external-agent DM is excluded:
 * its every turn is proxied to its own product, so Nessie never gives it a
 * reply shape or skips a turn with a reaction.
 */
export const isOneOnOneAgentRoom = (
  channel: { memberCount: number; systemChannelType: string | null; type: string },
  channelAgents: readonly unknown[],
): boolean =>
  isSinglePersonRoom(channel)
  && channel.systemChannelType !== 'external_agent'
  && channelAgents.length === 1
