import type { RenderContext } from './context.js'
import { h, svgMark } from './dom.js'
import { SEND_MARK_PATH } from './marks.js'

/*
 * The composer: a textarea that grows to five lines, Enter sends and
 * Shift+Enter or New line breaks a line, the round send button in the accent, a counter
 * from 1800 characters, and "Couldn't send · Retry" under the field when a
 * send fails (the text stays). The field refuses more than 2000 characters,
 * the server's `WEBSITE_CHAT_FIXED_LIMITS.messageMaxChars`.
 */

export const MESSAGE_MAX_CHARS = 2000
export const COUNTER_FROM = 1800
const LINE_HEIGHT = 22
const MAX_LINES = 5
const VERTICAL_PADDING = 18

export const COMPOSER_ID = 'nc-composer'

export type ComposerView = {
  block: HTMLElement
  textarea: HTMLTextAreaElement
  value(): string
  setValue(text: string): void
  clear(): void
  setStage(stage: 'form' | 'chat'): void
  setSending(sending: boolean): void
  setFailed(failed: boolean): void
}

export const createComposer = (ctx: RenderContext, onSubmit: () => void): ComposerView => {
  const { doc, words } = ctx
  const textarea = h(doc, 'textarea', {
    id: COMPOSER_ID,
    rows: 1,
    placeholder: words.placeholder,
    'aria-label': words.placeholder,
    maxlength: MESSAGE_MAX_CHARS,
    enterkeyhint: 'send',
  })
  const send = h(doc, 'button', { class: 'send', type: 'button', 'aria-label': words.startChatting, disabled: true }, [
    svgMark(doc, SEND_MARK_PATH, 20),
  ])
  const retry = h(doc, 'button', { type: 'button' }, [words.retry])
  const newLine = h(doc, 'button', { class: 'new-line', type: 'button' }, [words.newLine])
  const failed = h(doc, 'span', { class: 'failed', hidden: true }, [`${words.sendFailed} · `, retry])
  const counter = h(doc, 'span', { class: 'counter', hidden: true })
  const meta = h(doc, 'div', { class: 'meta' }, [failed, counter])
  const block = h(doc, 'div', {}, [h(doc, 'div', { class: 'composer' }, [textarea, send]), newLine, meta])

  let sending = false

  const refresh = (): void => {
    const length = textarea.value.length
    send.disabled = sending || textarea.value.trim().length === 0
    newLine.disabled = length >= MESSAGE_MAX_CHARS && textarea.selectionStart === textarea.selectionEnd
    counter.hidden = length < COUNTER_FROM
    counter.textContent = `${length} / ${MESSAGE_MAX_CHARS}`
    textarea.style.height = 'auto'
    const grown = Math.min(textarea.scrollHeight, LINE_HEIGHT * MAX_LINES + VERTICAL_PADDING)
    textarea.style.height = `${Math.max(grown, LINE_HEIGHT + VERTICAL_PADDING)}px`
  }

  textarea.addEventListener('input', refresh)
  textarea.addEventListener('select', refresh)
  newLine.addEventListener('click', () => {
    if (newLine.disabled) return
    textarea.focus()
    textarea.setRangeText('\n', textarea.selectionStart, textarea.selectionEnd, 'end')
    refresh()
  })
  textarea.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    if (!send.disabled) onSubmit()
  })
  send.addEventListener('click', onSubmit)
  retry.addEventListener('click', onSubmit)

  return {
    block,
    textarea,
    value: () => textarea.value,
    setValue: (text) => {
      textarea.value = text
      refresh()
    },
    clear: () => {
      textarea.value = ''
      refresh()
    },
    setStage: (stage) => send.setAttribute('aria-label', stage === 'form' ? words.startChatting : words.send),
    setSending: (next) => {
      sending = next
      refresh()
    },
    setFailed: (next) => {
      failed.hidden = !next
    },
  }
}
