import { initialOf, responderName, type RenderContext } from './context.js'
import { h, svgMark } from './dom.js'
import { CLOSE_MARK_PATH } from './marks.js'
import { createComposer, type ComposerView } from './render-composer.js'
import { createIntake, type IntakeView } from './render-intake.js'
import type { WidgetState } from './state.js'

/*
 * The panel's contents, built once per config: the header (picture, title,
 * status line, the full-screen close), the scrolling body (timeline, the
 * pre-chat card, the offline ending line), and the foot (composer or the
 * resolved block, then "Powered by Nessie"). mount.ts shows and hides the
 * parts by state; only the timeline is re-rendered as messages arrive.
 */

export type PanelView = {
  status: HTMLElement
  body: HTMLElement
  timeline: HTMLElement
  intake: IntakeView
  ending: HTMLElement
  composer: ComposerView
  resolved: HTMLElement
  restart: HTMLButtonElement
}

export type PanelHandlers = { onClose(): void; onSubmit(): void; onRestart(): void }

const renderAvatar = (ctx: RenderContext): HTMLElement => {
  const { doc, config } = ctx
  const avatarUrl = config.responder.agent?.avatarUrl ?? null
  // The header shows who answers: the agent that replies, else the product-owned chat brand.
  const name = config.responder.agent?.name ?? config.responder.displayName
  return h(doc, 'div', { class: 'avatar', 'aria-hidden': 'true' }, [
    avatarUrl ? h(doc, 'img', { src: avatarUrl, alt: '' }) : h(doc, 'span', {}, [initialOf(name)]),
  ])
}

export const buildPanel = (panel: HTMLElement, ctx: RenderContext, handlers: PanelHandlers): PanelView => {
  const { doc, words, config } = ctx

  const status = h(doc, 'div', { class: 'status' })
  const close = h(doc, 'button', { class: 'close', type: 'button', 'aria-label': words.closeChat }, [
    svgMark(doc, CLOSE_MARK_PATH),
  ])
  close.addEventListener('click', handlers.onClose)
  const head = h(doc, 'header', { class: 'head' }, [
    renderAvatar(ctx),
    h(doc, 'div', { class: 'titles' }, [h(doc, 'div', { class: 'title' }, [config.appearance.title]), status]),
    close,
  ])

  const timeline = h(doc, 'div', { class: 'timeline', 'aria-live': 'polite', 'aria-label': responderName(config) })
  const intake = createIntake(ctx)
  const ending = h(doc, 'div', { class: 'ending', hidden: true }, [words.replyByEmail])
  const body = h(doc, 'div', { class: 'body' }, [timeline, intake.card, ending])

  const composer = createComposer(ctx, handlers.onSubmit)
  const restart = h(doc, 'button', { class: 'restart', type: 'button' }, [words.startNew])
  restart.addEventListener('click', handlers.onRestart)
  const resolved = h(doc, 'div', { class: 'resolved', hidden: true }, [h(doc, 'span', {}, [words.closed]), restart])
  const powered = config.appearance.poweredBy
    ? h(doc, 'div', { class: 'powered' }, [
      h(doc, 'a', { href: 'https://nessie.works', target: '_blank', rel: 'noopener' }, [words.poweredBy]),
    ])
    : null
  const foot = h(doc, 'div', { class: 'foot' }, [composer.block, resolved, powered])

  panel.replaceChildren(head, body, foot)
  return { status, body, timeline, intake, ending, composer, resolved, restart }
}

/** The header's status line, by availability and who is on the conversation. */
export const statusLine = (ctx: RenderContext, state: WidgetState): string => {
  const { words, config } = ctx
  if (state.availability === 'leave_message') return words.statusLeaveMessage
  const handling = state.handling ?? (config.responder.agent ? 'agent' : 'waiting')
  if (handling === 'person') return words.statusPerson
  if (handling === 'agent') return words.statusAgent
  return words.statusPeople
}
