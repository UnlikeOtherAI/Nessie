import type { DemoScript, WebsiteChatTransport } from '../index.js'

/** The conversation every preview and the landing page's demo play. */
export const DEFAULT_DEMO_SCRIPT: DemoScript = [
  { author: 'visitor', text: 'Hi! Can I try Nessie before paying for it?' },
  {
    author: 'agent',
    authorName: 'Support',
    text: 'Yes. Every new team gets a full month free, and self-hosting is free for good. Want the link to start a team?',
  },
  { author: 'visitor', text: 'Yes please. Does the trial include agents?' },
  {
    author: 'agent',
    authorName: 'Support',
    text: 'It does: the built-in agents and any you design, with the same limits as a paid team. Here you go: nessie.works/start',
  },
]

/** Placeholder until the demo transport lands (docs/plans/2026-10-16-website-chat/widget.md). */
export const createDemoTransport = (_input?: { script?: DemoScript; replyDelayMs?: number }): WebsiteChatTransport => {
  throw new Error('website chat demo transport is not built yet')
}
