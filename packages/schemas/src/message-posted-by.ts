/**
 * `metadata.postedBy` on a person's message a program connected over MCP
 * posted for them (`nessie_channels_message_send`). It carries the person's
 * authorship, because the person's own credential sent it, but the person did
 * not type it. Only the two tools that act on "the person's own turn" read it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering",
 * D3): a ticket steer and a conversation move refuse a turn that holds one.
 * The server writes it from the door the message came through, never from a
 * request body.
 */
export const MESSAGE_POSTED_BY_METADATA_KEY = 'postedBy'
export const MESSAGE_POSTED_BY_PROGRAM = 'program' as const

export const isProgramPostedMessageMetadata = (metadata: unknown): boolean =>
  typeof metadata === 'object'
  && metadata !== null
  && !Array.isArray(metadata)
  && (metadata as Record<string, unknown>)[MESSAGE_POSTED_BY_METADATA_KEY] === MESSAGE_POSTED_BY_PROGRAM
