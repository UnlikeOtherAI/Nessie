import type {
  WebsiteChatAvailability,
  WebsiteChatEvent,
  WebsiteChatPublicConfig,
  WebsiteChatStartInput,
} from '@nessie/schemas'
import type { WebsiteChatHandle, WebsiteChatMountOptions, WebsiteChatWidgetEvent } from '../index.js'
import { createContext, type RenderContext } from './context.js'
import { websiteChatDevice } from './device.js'
import { createMemory, randomId } from './memory.js'
import { createPoller, isConversationGone } from './poller.js'
import { previewState } from './preview.js'
import { validateIntake } from './render-intake.js'
import { buildPanel, DISCLOSURE_ID, shownHandling, statusLine, type PanelView } from './render-panel.js'
import { applyAppearance, createShell, renderBubble } from './render-shell.js'
import { renderTimeline } from './render-timeline.js'
import { startConversationWithRecovery } from './start.js'
import { initialState, reduce, type WidgetAction, type WidgetState } from './state.js'

/** The API's refusal once the team has turned the chat off on every website. */
const WIDGET_TURNED_OFF = 'WIDGET_TURNED_OFF'

/*
 * The widget: one state, one reducer, one shell, and a panel whose parts
 * are shown by state. The transport is whatever the caller passes — the
 * API for a website, the demo for a preview — and the browser's memory is
 * whatever `storage` is, or nothing.
 */
export const mountWebsiteChat = (options: WebsiteChatMountOptions): WebsiteChatHandle => {
  if (options.placement === 'container' && !options.host) {
    throw new Error('website chat: container placement needs a host element')
  }
  const container = options.host ?? document.body
  const doc = container.ownerDocument
  const { transport } = options
  const memory = createMemory(options.storage ?? false, options.config.key)
  const shell = createShell(doc, options.placement, options.config.key)

  let sourceConfig = options.config
  let adapter = options.i18n
  let ctx: RenderContext = createContext(doc, sourceConfig, options.language, adapter)
  let state: WidgetState = initialState(options.config.availability)
  let view: PanelView | null = null
  let availabilityOverride: WebsiteChatAvailability | null = null
  let clientId: string | null = null
  let destroyed = false
  let visible = false
  let resumeStarted = false

  const destroy = (): void => {
    destroyed = true
    doc.defaultView?.removeEventListener('resize', syncDeviceVisibility)
    observer.disconnect()
    poller.stop()
    shell.host.remove()
  }

  // The team turned the chat off after this page loaded: any refused request takes the bubble down.
  const emit = (event: WebsiteChatWidgetEvent): void => {
    if (event.type === 'error' && event.detail instanceof Error && event.detail.message === WIDGET_TURNED_OFF) {
      destroy()
    }
    options.onEvent?.(event)
  }

  const sync = (previous: WidgetState | null): void => {
    if (!view) return
    shell.root.dataset.open = String(state.open)
    shell.root.dataset.unread = String(state.unread)
    shell.bubble.setAttribute('aria-expanded', String(state.open))
    shell.bubble.setAttribute('aria-label', state.open ? ctx.words.closeChat : ctx.config.appearance.label)
    shell.panel.setAttribute('aria-hidden', String(!state.open))
    shell.panel.inert = !state.open

    const offline = state.availability === 'leave_message'
    const form = state.stage === 'form'
    view.status.textContent = statusLine(ctx, state)
    // Whenever an agent answers, the visitor is told it is an AI and that a person can take over.
    const agentAnswers = shownHandling(ctx, state) === 'agent'
    view.disclosure.hidden = !agentAnswers
    if (agentAnswers) shell.panel.setAttribute('aria-describedby', DISCLOSURE_ID)
    else shell.panel.removeAttribute('aria-describedby')
    view.intake.setEmailRequired(offline)
    view.intake.card.hidden = !(form && view.intake.asksAnything(offline))
    view.ending.hidden = !(form && offline)
    view.composer.block.hidden = state.stage === 'resolved'
    view.resolved.hidden = state.stage !== 'resolved'
    view.composer.setStage(form ? 'form' : 'chat')
    view.composer.setSending(state.sending)
    view.composer.setFailed(state.failed)

    const conversationChanged = !previous
      || previous.timeline !== state.timeline
      || previous.typing !== state.typing
      || previous.stage !== state.stage
    if (conversationChanged) renderTimeline(view.timeline, ctx, state)
    if (conversationChanged || (previous && previous.open !== state.open)) {
      view.body.scrollTop = state.stage === 'form' ? 0 : view.body.scrollHeight
    }
  }

  const dispatch = (action: WidgetAction): void => {
    const previous = state
    state = reduce(state, action)
    sync(previous)
  }

  const poller = createPoller({
    transport,
    isOpen: () => visible && state.open,
    onEvents: (events: WebsiteChatEvent[]) => {
      const wasOpen = state.open
      for (const event of events) dispatch({ type: 'event', event })
      if (!wasOpen && state.unread) announce(ctx.words.newMessage)
      if (state.stage === 'resolved') poller.stop()
    },
    onError: (detail) => emit({ type: 'error', detail }),
    onGone: () => forgetConversation(),
  })

  /** This browser's conversation is no longer its own: back to a new one, the panel as it was. */
  const forgetConversation = (): void => {
    memory.clearConversation()
    clientId = null
    dispatch({ type: 'reset' })
  }

  const announce = (text: string): void => {
    shell.live.textContent = ''
    shell.live.textContent = text
  }

  /** Polls the conversation on screen, when there is one still open, from where its copy ends. */
  const watch = (): void => {
    if (visible && state.conversation && state.stage !== 'resolved') poller.watch(state.conversation, state.cursor)
    else poller.stop()
  }

  const focusComposer = (): void => {
    if (!view) return
    const target = state.stage === 'resolved' ? view.restart : view.composer.textarea
    target.focus({ preventScroll: true })
  }

  const openPanel = (): void => {
    if (!visible || state.open) return
    dispatch({ type: 'open' })
    poller.wake()
    focusComposer()
    emit({ type: 'opened' })
  }

  const closePanel = (): void => {
    if (!state.open) return
    dispatch({ type: 'close' })
    shell.bubble.focus({ preventScroll: true })
    emit({ type: 'closed' })
  }

  const startConversation = async (text: string): Promise<void> => {
    if (!view) return
    const offline = state.availability === 'leave_message'
    const values = view.intake.values()
    const errors = validateIntake(ctx.config.intake, offline, values, ctx.words)
    view.intake.showErrors(errors)
    if (Object.keys(errors).length > 0) return
    const input: Omit<WebsiteChatStartInput, 'visitorId'> = {
      pageUrl: options.pageUrl,
      language: ctx.language,
      message: text,
    }
    const name = values.name.trim()
    const email = values.email.trim()
    if (name) input.name = name
    if (email) input.email = email
    // The words beside the tick box: the agreement is recorded to exactly these,
    // and a later form is ticked only beside the same words.
    const agreedTo = ctx.config.intake.consent.required && values.consent ? ctx.config.intake.consent.text : null
    if (agreedTo !== null) {
      input.consentAcceptedAt = new Date().toISOString()
      input.consentText = agreedTo
      input.consentSourceText = sourceConfig.intake.consent.text
    }
    dispatch({ type: 'sending' })
    try {
      const conversation = await startConversationWithRecovery(transport, memory, input, () => destroyed)
      if (destroyed) return
      memory.save({
        conversationId: conversation.conversationId,
        visitorToken: conversation.visitorToken,
        name: input.name ?? null,
        email: input.email ?? null,
        consentAcceptedAt: input.consentAcceptedAt ?? null,
        consentText: agreedTo,
      })
      view.composer.clear()
      dispatch({ type: 'conversation', conversation })
      emit({ type: 'started', conversationId: conversation.conversationId })
      watch()
    } catch (detail) {
      if (destroyed) return
      emit({ type: 'error', detail })
      if (detail instanceof Error && detail.message === 'CONSENT_CHANGED') {
        await askConsentAgain()
        return
      }
      dispatch({ type: 'sendFailed' })
    }
  }

  /**
   * The team rewrote the agreement sentence after this page loaded: the
   * widget fetches the config, shows the new sentence unticked with a line
   * saying why, and keeps the message and the other answers.
   */
  const askConsentAgain = async (): Promise<void> => {
    let config: WebsiteChatPublicConfig
    try {
      config = await transport.config()
    } catch (detail) {
      if (!destroyed) {
        emit({ type: 'error', detail })
        dispatch({ type: 'sendFailed' })
      }
      return
    }
    if (destroyed || !view) return
    applyConfig(config)
    view.intake.fill({ ...view.intake.values(), consent: false })
    view.intake.showErrors({ consent: ctx.words.consentChanged })
    dispatch({ type: 'askAgain' })
  }

  const sendMessage = async (text: string): Promise<void> => {
    const conversation = state.conversation
    if (!view || !conversation) return
    clientId ??= randomId()
    dispatch({ type: 'sending' })
    try {
      const message = await transport.send(conversation, { text, clientId })
      if (destroyed) return
      clientId = null
      view.composer.clear()
      dispatch({ type: 'sent', message })
      emit({ type: 'sent', messageId: message.id })
    } catch (detail) {
      if (destroyed) return
      emit({ type: 'error', detail })
      if (isConversationGone(detail)) {
        poller.stop()
        forgetConversation()
        return
      }
      dispatch({ type: 'sendFailed' })
    }
  }

  const submit = (): void => {
    if (!view || state.sending || state.stage === 'resolved') return
    const text = view.composer.value().trim()
    if (!text) return
    void (state.stage === 'form' ? startConversation(text) : sendMessage(text))
  }

  const restart = (): void => {
    memory.clearConversation()
    clientId = null
    poller.stop()
    dispatch({ type: 'reset' })
    focusComposer()
  }

  /** Builds the panel's contents for the current config, carrying the form's answers and the draft over. */
  const build = (): void => {
    const carried = view ? { intake: view.intake.values(), draft: view.composer.value() } : null
    const focused = shell.shadow.activeElement?.id
    view = buildPanel(shell.panel, ctx, { onClose: closePanel, onSubmit: submit, onRestart: restart })
    const remembered = memory.read()
    view.intake.fill(carried?.intake ?? {
      name: remembered.name ?? '',
      email: remembered.email ?? '',
      // An earlier agreement ticks the box only beside the same sentence.
      consent: Boolean(remembered.consentAcceptedAt) && remembered.consentText === ctx.config.intake.consent.text,
    })
    if (carried) view.composer.setValue(carried.draft)
    if (focused) shell.shadow.getElementById(focused)?.focus({ preventScroll: true })
  }

  const resume = async (): Promise<void> => {
    const remembered = memory.read()
    if (!remembered.conversationId || !remembered.visitorToken) return
    try {
      const conversation = await transport.resume(remembered.conversationId, remembered.visitorToken)
      if (destroyed) return
      if (!conversation) {
        memory.clearConversation()
        return
      }
      dispatch({ type: 'conversation', conversation })
      watch()
    } catch (detail) {
      if (!destroyed) emit({ type: 'error', detail })
    }
  }

  /** The design preview stays visible; device choices control the installed chat. */
  const syncDeviceVisibility = (): void => {
    const next = options.placement === 'container'
      || ctx.config.appearance.devices.includes(websiteChatDevice(doc.defaultView?.innerWidth ?? 1024))
    if (next === visible) return
    visible = next
    shell.host.style.display = visible ? 'block' : 'none'
    shell.host.inert = !visible
    if (!visible) {
      if (state.open) {
        dispatch({ type: 'close' })
        emit({ type: 'closed' })
      }
      poller.stop()
      return
    }
    if (!resumeStarted) {
      resumeStarted = true
      void resume()
    }
    watch()
  }

  shell.bubble.addEventListener('click', () => (state.open ? closePanel() : openPanel()))
  shell.panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    closePanel()
  })

  /** Re-renders with a new config, carrying the form's answers and the draft over. */
  const applyConfig = (config: WebsiteChatPublicConfig): void => {
    const previousConsent = ctx.config.intake.consent.text
    sourceConfig = config
    ctx = createContext(doc, sourceConfig, options.language, adapter)
    applyAppearance(shell, ctx.config.appearance)
    renderBubble(shell, doc, ctx.config.appearance)
    build()
    if (view && previousConsent !== ctx.config.intake.consent.text) {
      view.intake.fill({ ...view.intake.values(), consent: false })
    }
    shell.root.lang = ctx.language
    // A rebuilt panel starts empty; the conversation it held is drawn again from the state.
    sync(null)
    dispatch({ type: 'availability', availability: availabilityOverride ?? config.availability })
    syncDeviceVisibility()
  }

  applyAppearance(shell, ctx.config.appearance)
  renderBubble(shell, doc, ctx.config.appearance)
  build()
  sync(null)
  shell.host.style.display = 'none'
  shell.host.inert = true
  shell.root.lang = ctx.language
  const observer = new MutationObserver(() => applyConfig(sourceConfig))
  if (options.placement === 'viewport') observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] })
  container.append(shell.host)
  syncDeviceVisibility()
  if (options.placement === 'viewport') doc.defaultView?.addEventListener('resize', syncDeviceVisibility)

  return {
    open: openPanel,
    close: closePanel,
    update: applyConfig,
    setI18n: (next) => { adapter = next; applyConfig(sourceConfig) },
    show: (preview) => {
      availabilityOverride = preview === 'offline' ? 'leave_message' : null
      dispatch({ type: 'replace', state: previewState(preview, ctx.config.availability, Date.now()) })
      watch()
    },
    destroy,
  }
}
