/** Where a conversation lives — one spelling of the route, for every caller. */
export const conversationPath = (conversation: { id: string; channel: { id: string } }): string =>
  `/channels/${encodeURIComponent(conversation.channel.id)}`
  + `/threads/${encodeURIComponent(conversation.id)}`
