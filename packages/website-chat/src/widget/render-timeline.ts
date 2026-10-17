import type { WebsiteChatMessage } from '@nessie/schemas'
import { initialOf, responderName, type RenderContext } from './context.js'
import { h } from './dom.js'
import type { TimelineEntry, WidgetState } from './state.js'

/*
 * The body's conversation: the welcome as the responder's first message,
 * then every message in runs by author (the name above the first of a
 * team run, the picture beside it, the time under the run), the system
 * lines centred, and the typing dots in a team bubble at the end.
 */

type Run = { author: 'visitor' | 'team'; name: string; avatarUrl: string | null; messages: WebsiteChatMessage[] }

const runsOf = (ctx: RenderContext, timeline: readonly TimelineEntry[]): (Run | Exclude<TimelineEntry, { kind: 'message' }>)[] => {
  const out: (Run | Exclude<TimelineEntry, { kind: 'message' }>)[] = []
  for (const entry of timeline) {
    if (entry.kind === 'system') {
      out.push(entry)
      continue
    }
    const { message } = entry
    const author = message.author === 'visitor' ? 'visitor' : 'team'
    const neutral = ctx.config.responder.teamName ?? ctx.config.appearance.title
    const name = message.author === 'visitor' ? ''
      : message.authorName ?? (message.author === 'person' ? neutral : responderName(ctx.config))
    const last = out[out.length - 1]
    if (last && 'messages' in last && last.author === author && last.name === name) {
      last.messages.push(message)
      continue
    }
    const agent = ctx.config.responder.agent
    const avatarUrl = message.author === 'agent' && agent && agent.name === name ? agent.avatarUrl : null
    out.push({ author, name, avatarUrl, messages: [message] })
  }
  return out
}

const picture = (ctx: RenderContext, name: string, avatarUrl: string | null): HTMLElement =>
  h(ctx.doc, 'span', { class: 'pic', 'aria-hidden': 'true' }, [
    avatarUrl ? h(ctx.doc, 'img', { src: avatarUrl, alt: '' }) : h(ctx.doc, 'span', {}, [initialOf(name)]),
  ])

const renderRun = (ctx: RenderContext, run: Run, clock: Intl.DateTimeFormat): HTMLElement => {
  const { doc } = ctx
  const bubbles = run.messages.map((message) => h(doc, 'div', { class: 'msg' }, [message.text]))
  const last = run.messages[run.messages.length - 1]
  const column = h(doc, 'div', { class: 'msgs' }, [
    run.author === 'team' ? h(doc, 'div', { class: 'who' }, [run.name]) : null,
    ...bubbles,
  ])
  return h(doc, 'div', { class: `run ${run.author}` }, [
    h(doc, 'div', { class: 'row' }, [run.author === 'team' ? picture(ctx, run.name, run.avatarUrl) : null, column]),
    last ? h(doc, 'div', { class: 'when' }, [clock.format(new Date(last.at))]) : null,
  ])
}

const renderWelcome = (ctx: RenderContext): HTMLElement | null => {
  const { doc, config } = ctx
  if (!config.appearance.welcome.trim()) return null
  const name = responderName(config)
  return h(doc, 'div', { class: 'run team' }, [
    h(doc, 'div', { class: 'row' }, [
      picture(ctx, name, config.responder.agent?.avatarUrl ?? null),
      h(doc, 'div', { class: 'msgs' }, [
        h(doc, 'div', { class: 'who' }, [name]),
        h(doc, 'div', { class: 'msg' }, [config.appearance.welcome]),
      ]),
    ]),
  ])
}

const renderTyping = (ctx: RenderContext): HTMLElement => {
  const { doc, config, words } = ctx
  const name = responderName(config)
  return h(doc, 'div', { class: 'run team typing', 'aria-label': words.typing }, [
    h(doc, 'div', { class: 'row' }, [
      picture(ctx, name, config.responder.agent?.avatarUrl ?? null),
      h(doc, 'div', { class: 'msgs' }, [h(doc, 'div', { class: 'msg' }, [h(doc, 'i'), h(doc, 'i'), h(doc, 'i')])]),
    ]),
  ])
}

const systemText = (ctx: RenderContext, entry: Exclude<TimelineEntry, { kind: 'message' }>): string =>
  entry.line === 'joined' ? ctx.words.joined.replace('{name}', entry.name) : ctx.words.handedOver

export const renderTimeline = (container: HTMLElement, ctx: RenderContext, state: WidgetState): void => {
  const clock = new Intl.DateTimeFormat(ctx.language, { hour: 'numeric', minute: '2-digit' })
  const nodes: HTMLElement[] = []
  const welcome = renderWelcome(ctx)
  if (welcome) nodes.push(welcome)
  for (const item of runsOf(ctx, state.timeline)) {
    nodes.push('messages' in item
      ? renderRun(ctx, item, clock)
      : h(ctx.doc, 'div', { class: 'sys' }, [systemText(ctx, item)]))
  }
  if (state.typing) nodes.push(renderTyping(ctx))
  container.replaceChildren(...nodes)
}
