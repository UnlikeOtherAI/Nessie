import type {
  WebsiteChatEvent,
  WebsiteChatMessage,
  WebsiteChatPublicConfig,
} from '@nessie/schemas'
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

/** What the demo's `config()` answers: the schema's defaults, answered by Nessie's own Support agent. */
export const DEMO_CONFIG: WebsiteChatPublicConfig = {
  key: 'demo',
  appearance: {
    position: 'bottom-right',
    offset: 24,
    shape: 'circle',
    size: 'medium',
    icon: { kind: 'mark', name: 'chat' },
    accent: '#0266fa',
    theme: 'auto',
    label: 'Chat with us',
    title: 'Chat with us',
    welcome: 'Hi! Ask us anything. A person or our assistant will answer right here.',
    poweredBy: true,
    language: 'auto',
  },
  intake: {
    name: 'optional',
    email: 'optional',
    consent: { required: false, text: 'I agree to the terms and the privacy policy.', url: null },
  },
  responder: { teamName: 'Nessie', agent: { name: 'Support', avatarUrl: null } },
  availability: 'live',
}

const uuid = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

type Scheduled = { seq: number; dueAt: number; event: WebsiteChatEvent }

/*
 * Plays the script with no network and no storage. Each visitor message —
 * `start` and every `send` — moves the script to the next team turns and
 * schedules them: a `typing` event at once, the `message` after
 * `replyDelayMs`, the next turn after another delay. `events` answers as
 * soon as a scheduled event is due, or after `waitMs`. The script does not
 * care what the visitor wrote; a preview is a picture of the conversation,
 * not an answer to it.
 */
export const createDemoTransport = (
  input: { script?: DemoScript; replyDelayMs?: number } = {},
): WebsiteChatTransport => {
  const script = input.script ?? DEFAULT_DEMO_SCRIPT
  const replyDelayMs = input.replyDelayMs ?? 900
  const conversationId = uuid()
  const queue: Scheduled[] = []
  const waiting = new Set<() => void>()
  let position = 0
  let seq = 0

  const schedule = (dueAt: number, event: WebsiteChatEvent): void => {
    seq += 1
    queue.push({ seq, dueAt, event })
    for (const wake of waiting) wake()
  }

  const playTeamTurns = (): void => {
    if (script[position]?.author === 'visitor') position += 1
    let at = Date.now()
    for (; position < script.length; position += 1) {
      const turn = script[position]
      if (!turn || turn.author === 'visitor') break
      if (turn.author === 'person') schedule(at, { type: 'handling', handling: 'person' })
      schedule(at, { type: 'typing', author: turn.author, typing: true })
      at += replyDelayMs
      schedule(at, {
        type: 'message',
        message: {
          id: uuid(),
          author: turn.author,
          authorName: turn.authorName ?? null,
          text: turn.text,
          at: new Date(at).toISOString(),
        },
      })
    }
  }

  const visitorMessage = (text: string): WebsiteChatMessage => ({
    id: uuid(),
    author: 'visitor',
    authorName: null,
    text,
    at: new Date().toISOString(),
  })

  /** Resolves at `until`, or earlier when something new is scheduled. */
  const sleepUntil = (until: number): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, Math.max(0, until - Date.now()))
      waiting.add(done)
    })

  return {
    config: () => Promise.resolve(DEMO_CONFIG),
    start: (startInput) => {
      const message = visitorMessage(startInput.message)
      playTeamTurns()
      return Promise.resolve({ conversationId, visitorToken: 'demo', state: 'open', handling: 'agent', messages: [message] })
    },
    resume: () => Promise.resolve(null),
    send: (_conversation, messageInput) => {
      const message = visitorMessage(messageInput.text)
      playTeamTurns()
      return Promise.resolve(message)
    },
    events: async (_conversation, cursor, waitMs) => {
      const after = cursor ? Number(cursor) : 0
      const deadline = Date.now() + waitMs
      for (;;) {
        const now = Date.now()
        const pending = queue.filter((item) => item.seq > after)
        const due = pending.filter((item) => item.dueAt <= now)
        if (due.length > 0 || now >= deadline) {
          const last = due[due.length - 1]
          return { events: due.map((item) => item.event), cursor: last ? String(last.seq) : cursor }
        }
        await sleepUntil(Math.min(deadline, ...pending.map((item) => item.dueAt)))
      }
    },
  }
}
