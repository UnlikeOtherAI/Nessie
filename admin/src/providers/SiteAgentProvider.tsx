import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { createPageTools, registerPageWebMcp, type PageTools } from '@nessie/site-agent-browser'
import { captureSiteAgentPublicationContext, SiteAgentPageSchema, type SiteAgentChatInput,
  type SiteAgentPage, type SiteAgentPublicationContext } from '@nessie/schemas'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentChatApi, useSiteAgentPilot, type SiteAgentChatApi } from '../facades/site-agents/chat'
import { financeAssistantGuideText, financeGuideCall, readFinanceAssistantGuide,
  type FinanceAssistantGuide } from '../facades/finance-help/assistant-reply'
import { siteAgentPageEvidence, siteAgentPageRoots, siteAgentRoundObservation } from '../lib/site-agent-page'
import { appendSiteAgentProgress, appendSiteAgentReply, retireSiteAgentConversation }
  from '../lib/site-agent-conversation'
import { splitSiteAgentScreenshotResult } from '../lib/site-agent-turn'
import { siteAgentHostCards } from '../lib/site-agent-host-cards'
import { siteAgentFailure, type SiteAgentFailure } from '../lib/site-agent-failure'
import { useViewport } from '../hooks/useViewport'
import { isPrivateFinanceSiteAgentRoute, siteAgentObservationRoots, siteAgentPageAddress,
  siteAgentPageTitle, siteAgentRouteTemplate } from '../navigation/site-agent-route'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useTabParam } from '../navigation/useTabParam'
import { SiteAgentContext, SiteAgentDrawerContext,
  type SiteAgentChatMessage, type SiteAgentMode, type SiteAgentRail, type SiteAgentScreenshotPreview } from './site-agent-context'
import type { SiteAgentPageTransport } from './site-agent-page-transport'
import { prepareSiteAgentPageAction } from './site-agent-presentation'

const MODES = ['help', 'chat', 'page'] as const
const MAX_ROUNDS = 24
const subscribeNever = () => () => undefined
const alwaysReady = () => true
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 350))

/** Remounted by TeamQueryProvider: no conversation, observation or command can survive team admission. */
export const SiteAgentProvider = ({ children, transport, endpoint, admission, siteOrigin, chatApi }: {
  children: ReactNode
  transport?: SiteAgentPageTransport
  endpoint?: string
  admission?: { enabled: boolean; canTeach: boolean }
  siteOrigin?: string
  chatApi?: SiteAgentChatApi
}) => {
  const { i18n, t } = useTranslation('common')
  const financeTitle = t('screenRoots.finance')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const defaultApi = useSiteAgentChatApi(endpoint, siteOrigin)
  const api: SiteAgentChatApi = chatApi ?? defaultApi
  const sessionCanSend = useSyncExternalStore(api.session?.subscribe ?? subscribeNever,
    api.session?.canSend ?? alwaysReady, alwaysReady)
  const pilot = useSiteAgentPilot(!admission)
  const enabled = (admission ?? pilot.data)?.enabled === true
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const location = useLocation()
  const [mode, setMode] = useTabParam('assistant', MODES, 'page')
  const supported = Boolean(transport) || siteAgentRouteTemplate(location.pathname) !== null
  const [fallbackOpen, setFallbackOpen] = useState(false)
  const [messages, setMessages] = useState<SiteAgentChatMessage[]>([])
  const [screenshot, setScreenshot] = useState<SiteAgentScreenshotPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<SiteAgentFailure | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<'saved' | 'refused' | null>(null)
  const [observation, setObservation] = useState<{
    id: string; epoch: string; page: SiteAgentPage; context: SiteAgentPublicationContext
  } | null>(null)
  const [procedureCandidate, setProcedureCandidate] = useState<string | null>(null)
  const epoch = useRef<string>(crypto.randomUUID())
  const instance = useRef<string>(crypto.randomUUID())
  const rails = useRef(new Map<string, SiteAgentRail>())
  const tools = useRef<PageTools | SiteAgentPageTransport | null>(null)
  const active = useRef<AbortController | null>(null)
  const activeTurn = useRef<{ id: string; finish: NonNullable<SiteAgentChatApi['session']>['finish'] } | null>(null)
  const pageSync = useRef<Promise<unknown>>(Promise.resolve())
  const inference = useRef<SiteAgentChatMessage[]>([])
  const awaitingInput = useRef(false)
  const mounted = useRef(true)
  const inputs = { api, location, navigation, setMode, enabled, wide, transport, fallbackOpen, locale, financeTitle }
  const latest = useRef(inputs)
  latest.current = inputs

  const currentRail = useCallback(() => [...rails.current.values()].find((rail) =>
    rail.path === latest.current.location.pathname), [])
  const show = useCallback((next: SiteAgentMode) => {
    latest.current.setMode(next)
    const rail = currentRail()
    if (rail) rail.show()
    else setFallbackOpen(true)
  }, [currentRail])
  const registerRail = useCallback((id: string, rail: SiteAgentRail) => {
    rails.current.set(id, rail)
    return () => { if (rails.current.get(id) === rail) rails.current.delete(id) }
  }, [])
  const closeFallback = useCallback(() => setFallbackOpen(false), [])
  // Chat updates must not re-render the host page between observation and
  // dispatch. The iframe uses this same isolation through its document boundary.
  const drawer = useMemo(() => ({ enabled, mode, setMode, show, fallbackOpen, closeFallback, registerRail }),
    [closeFallback, enabled, fallbackOpen, mode, registerRail, setMode, show])
  const stop = useCallback(() => {
    active.current?.abort()
    active.current = null
    const turn = activeTurn.current
    activeTurn.current = null
    if (turn) void turn.finish(turn.id, 'stopped').catch(() => undefined)
    inference.current = []
    awaitingInput.current = false
    setBusy(false)
    setScreenshot(null)
  }, [])
  const replaceMessages = useCallback((next: SiteAgentChatMessage[]) => {
    stop()
    inference.current = []
    awaitingInput.current = false
    setMessages(latest.current.api.session ? next : next.slice(-20))
    setError(null)
    setObservation(null)
    setProcedureCandidate(null)
  }, [stop])
  const prependMessages = useCallback((previous: SiteAgentChatMessage[]) => {
    if (!active.current) setMessages((current) => [...previous, ...current])
  }, [])
  const retire = useCallback(() => {
    const remote = latest.current.transport?.getPage()
    epoch.current = remote?.epoch ?? crypto.randomUUID()
    if (remote) instance.current = remote.instanceId
    tools.current?.invalidate?.()
    setObservation(null)
    setProcedureCandidate(null)
    setSaved(null)
    setScreenshot(null)
    inference.current = awaitingInput.current || active.current
      ? inference.current.filter((message) => message.role === 'user') : []
    const template = remote?.routeTemplate ?? siteAgentRouteTemplate(latest.current.location.pathname)
    if (latest.current.enabled && template) {
      const currentEpoch = epoch.current
      const currentApi = latest.current.api
      pageSync.current = pageSync.current.catch(() => undefined)
        .then(() => currentApi.page(currentEpoch, template, instance.current))
      void pageSync.current.catch((error) => { if (mounted.current) setError(siteAgentFailure(error)) })
    }
  }, [])
  const pageAddress = useMemo(() => {
    if (transport) return 'host-page'
    return siteAgentPageAddress({ ...location, origin: window.location.origin })
  }, [location, transport])
  useLayoutEffect(() => {
    if (!enabled) stop()
    retire()
  }, [pageAddress, enabled, retire, stop])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; active.current?.abort() }
  }, [])
  useEffect(() => {
    if (!enabled || !transport) return
    tools.current = transport
    retire()
    const dispose = transport.subscribeEpoch(() => {
      retire()
    })
    const visibility = transport.subscribeVisibility((visible) => { if (!visible) stop() })
    const revoked = transport.chat?.subscribeRevocation(() => { stop(); setError('connection') })
    return () => { dispose(); visibility(); revoked?.(); if (tools.current === transport) tools.current = null }
  }, [enabled, retire, stop, transport])
  useEffect(() => {
    if (!enabled || !supported || transport) return
    const roots = () => siteAgentObservationRoots(isPrivateFinanceSiteAgentRoute(window.location.pathname)
      ? window.location.pathname : latest.current.location.pathname, siteAgentPageRoots(document))
    const pageTools = createPageTools({ document, epoch: () => epoch.current, roots, showHelp: show,
      onCapabilitiesChanged: retire,
      back: () => latest.current.navigation?.performBack(),
      beforeAction: () => prepareSiteAgentPageAction({ rail: currentRail(), wide: latest.current.wide,
        fallbackOpen: latest.current.fallbackOpen, closeFallback: () => setFallbackOpen(false) }),
    })
    tools.current = pageTools
    let disposeNative: (() => void) | null = null
    let disposed = false
    void registerPageWebMcp(document, pageTools).then((dispose) => {
      if (disposed) dispose()
      else disposeNative = dispose
    }).catch((error) => { if (mounted.current) setError(siteAgentFailure(error)) })
    let previous = roots()[0]
    const observer = new MutationObserver(() => {
      const current = roots()[0]
      if (current !== previous) { previous = current; retire() }
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true })
    return () => {
      disposed = true
      disposeNative?.()
      observer.disconnect()
      pageTools.dispose()
      if (tools.current === pageTools) tools.current = null
    }
  }, [currentRail, enabled, retire, show, supported, transport])

  const send = useCallback(async (message: string) => {
    if (!enabled || active.current || latest.current.api.session?.canSend() === false
      || latest.current.transport?.isVisible() === false || !message.trim()) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError(null)
    setScreenshot(null)
    setSaved(null)
    pageSync.current = pageSync.current.catch(() => {
      const remote = latest.current.transport?.getPage()
      const template = remote?.routeTemplate ?? siteAgentRouteTemplate(latest.current.location.pathname)
      if (!template) throw new Error('page_unavailable')
      return latest.current.api.page(epoch.current, template, instance.current)
    })
    const goal = { role: 'user' as const, content: message.trim().slice(0, 4000) }
    const conversation = [...(awaitingInput.current ? inference.current : []), goal].slice(-20)
    awaitingInput.current = false
    let conversationEpoch = epoch.current
    setMessages((current) => latest.current.api.session ? [...current, goal] : [...current, goal].slice(-20))
    let continuation: SiteAgentChatInput['continuation']
    let result: SiteAgentChatInput['result']
    let progress: NonNullable<SiteAgentChatInput['progress']> = []
    let pageActionRan = false
    const guides = new Map<string, FinanceAssistantGuide>()
    let lastGuide: FinanceAssistantGuide | undefined
    const showGuide = (page: SiteAgentPage, ...written: FinanceAssistantGuide[]): boolean => {
      if (!written.length || controller.signal.aborted || active.current !== controller || !mounted.current
        || page.epoch !== epoch.current || page.instanceId !== instance.current
        || latest.current.transport?.isVisible() === false) return false
      const reply = { role: 'assistant' as const, source: 'finance-help' as const,
        content: financeAssistantGuideText(...written) }
      setObservation(null)
      setProcedureCandidate(null)
      setMessages(current => [...current, reply].slice(-20))
      inference.current = []
      return true
    }
    const recoverGuide = async (page: SiteAgentPage, registry: PageTools | SiteAgentPageTransport,
      requestedGuide = lastGuide): Promise<boolean> => {
      const call = financeGuideCall(page, siteOrigin, window.location.origin)
      if (!call || controller.signal.aborted || page.epoch !== epoch.current) return false
      let currentGuide = requestedGuide && guides.get(requestedGuide.pageOnScreen)
      if (!currentGuide) {
        // One read of the current guide covers multi-step questions that started on a narrower topic.
        pageActionRan = true
        const outcome = await registry.execute(call.name, call.arguments, controller.signal)
        currentGuide = readFinanceAssistantGuide(call, outcome)
      }
      const written = [currentGuide, requestedGuide].filter(guide => guide !== undefined)
      return showGuide(page, ...written)
    }
    let releasePage: (() => void) | undefined
    let durableTurn: { id: string; finish: NonNullable<SiteAgentChatApi['session']>['finish'] } | undefined
    try {
      const session = latest.current.api.session
      if (session) {
        durableTurn = { id: await session.begin(goal.content, instance.current), finish: session.finish }
        if (controller.signal.aborted) { await durableTurn.finish(durableTurn.id, 'stopped'); return }
        activeTurn.current = durableTurn
      }
      releasePage = await latest.current.transport?.chat?.acquirePage(controller.signal)
      if (controller.signal.aborted) return
      for (let round = 0; round < MAX_ROUNDS && !controller.signal.aborted; round += 1) {
        if (conversationEpoch !== epoch.current) {
          retireSiteAgentConversation(conversation, goal)
          result = undefined
          guides.clear()
          lastGuide = undefined
          conversationEpoch = epoch.current
        }
        const registry = tools.current
        const remote = latest.current.transport?.getPage()
        const template = remote?.routeTemplate ?? siteAgentRouteTemplate(latest.current.location.pathname)
        if (!registry || !template) throw new Error('page_unavailable')
        const pageEpoch = epoch.current
        const snapshot = await siteAgentRoundObservation(registry, result, controller.signal)
        if (snapshot.status !== 'observed' || pageEpoch !== epoch.current) continue
        const snapshotValue = typeof snapshot.value === 'object' && snapshot.value !== null
          ? snapshot.value as Record<string, unknown> : {}
        const evidence = siteAgentPageEvidence(snapshot.value)
        const page = SiteAgentPageSchema.parse({ epoch: pageEpoch, instanceId: instance.current,
          routeTemplate: template,
          title: siteAgentPageTitle(remote ? template : latest.current.location.pathname,
            latest.current.financeTitle, remote?.title),
          text: evidence.text,
          tools: registry.descriptors.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          capabilityFingerprint: snapshotValue.capabilityFingerprint,
          capabilityStatus: evidence.controlsTruncated && snapshotValue.capabilityStatus === 'ready'
            ? 'truncated' : snapshotValue.capabilityStatus,
          capabilities: snapshotValue.capabilities,
        })
        await pageSync.current
        if (controller.signal.aborted || pageEpoch !== epoch.current
          || latest.current.transport?.isVisible() === false) { result = undefined; continue }
        const context = captureSiteAgentPublicationContext({ messages: conversation, result })
        let answer
        try {
          answer = await latest.current.api.chat(
            { page, ...(continuation ? { continuation } : {}),
              locale: latest.current.transport?.getLanguage?.() || latest.current.locale,
              messages: context.messages, ...(progress.length ? { progress } : {}),
              ...(context.result ? { result: context.result } : {}) },
            controller.signal,
          )
        } catch (cause) {
          if (cause instanceof ApiClientError && cause.code === 'SITE_AGENT_ROUND_ABANDONED') {
            result = undefined; continue
          }
          if (!durableTurn && pageEpoch !== epoch.current) { result = undefined; continue }
          if (!durableTurn && cause instanceof ApiClientError && cause.code === 'SITE_AGENT_MODEL_INVALID'
            && await recoverGuide(page, registry)) return
          throw cause
        }
        if (controller.signal.aborted || !mounted.current) return
        continuation = answer.continuation
        if (answer.pageEpoch !== epoch.current || !('pageInstanceId' in answer)
          || answer.pageInstanceId !== instance.current) { result = undefined; continue }
        setObservation(answer.canTeach ? { id: answer.observationId, epoch: pageEpoch, page, context } : null)
        setProcedureCandidate(answer.canTeach && 'procedureCandidate' in answer
          && typeof answer.procedureCandidate === 'string' ? answer.procedureCandidate : null)
        const visibleReply = answer.reply.trim()
        if (visibleReply) {
          const reply = { role: 'assistant' as const, content: answer.reply.slice(0, 4000) }
          appendSiteAgentReply(conversation, reply)
          setMessages((current) => latest.current.api.session ? [...current, reply] : [...current, reply].slice(-20))
        }
        inference.current = [...conversation]
        if (!answer.action) {
          if (!durableTurn && !visibleReply && !answer.procedureCandidate
            && await recoverGuide(page, registry)) return
          awaitingInput.current = answer.turnState === 'needs_input'
          if (!awaitingInput.current) inference.current = []
          return
        }
        const guideCall = !durableTurn
          ? financeGuideCall(page, siteOrigin, window.location.origin, answer.action) : undefined
        if (guideCall) {
          const topic = guideCall.arguments.arguments.page ?? lastGuide?.pageOnScreen
          const repeated = topic && guides.get(topic)
          if (repeated && await recoverGuide(page, registry, repeated)) return
        }
        if (!['page_inspect', 'page_screenshot', 'help_show'].includes(answer.action.name)) pageActionRan = true
        if (durableTurn) await latest.current.api.session?.claim(durableTurn.id, controller.signal)
        if (controller.signal.aborted) return
        const outcome = await registry.execute(answer.action.name, answer.action.arguments, controller.signal)
        if (controller.signal.aborted || active.current !== controller || !mounted.current) return
        if (guideCall && pageEpoch === epoch.current) {
          const observedGuide = readFinanceAssistantGuide(guideCall, outcome)
          if (observedGuide) {
            lastGuide = observedGuide
            guides.set(observedGuide.help.pageId, observedGuide)
          }
        }
        const resources=latest.current.transport?.resources
        const session=latest.current.api.session
        if(durableTurn && resources && session && answer.action.name==='page_tool_execute' && outcome.status==='dispatched') {
          const candidates=siteAgentHostCards(outcome.value)
          const checked=await Promise.all(candidates.map(async (reference)=>({
            reference,result:await resources.resolve(reference,controller.signal),
          })))
          const allowed=checked.filter((item)=>item.result.status==='available').map((item)=>item.reference)
          if(allowed.length && !controller.signal.aborted) {
            const cards=await session.recordCards(durableTurn.id,allowed,controller.signal)
            if(!controller.signal.aborted && mounted.current) setMessages((current)=>[
              ...current,{role:'assistant',content:'',cards},
            ])
          }
        }
        await pause()
        if (controller.signal.aborted || active.current !== controller || !mounted.current) return
        const nextTemplate = latest.current.transport?.getPage().routeTemplate
          ?? siteAgentRouteTemplate(latest.current.location.pathname)
        if (nextTemplate) progress = appendSiteAgentProgress(progress, {
          fromRouteTemplate: template, toRouteTemplate: nextTemplate, action: answer.action.name,
          status: outcome.status,
        })
        const toolResult = pageEpoch === epoch.current ? { name: answer.action.name, ...outcome } : undefined
        if (toolResult?.name === 'page_screenshot') {
          const split = splitSiteAgentScreenshotResult(toolResult)
          result = split.result
          if (pageEpoch === epoch.current && split.preview) setScreenshot(split.preview)
        } else result = toolResult
      }
      if (!controller.signal.aborted) setError('connection')
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) setError(siteAgentFailure(error))
    } finally {
      if (pageActionRan && latest.current.transport?.isVisible()) {
        await latest.current.transport.execute('help_show', { mode: 'chat' }).catch(() => undefined)
      }
      releasePage?.()
      if (durableTurn) {
        if (activeTurn.current === durableTurn) activeTurn.current = null
        await durableTurn.finish(durableTurn.id, 'interrupted').catch(() => undefined)
      }
      if (active.current === controller) { active.current = null; if (mounted.current) setBusy(false) }
    }
  }, [enabled, siteOrigin])

  const saveProcedure = useCallback(async (candidate: string) => {
    if (!observation || observation.epoch !== epoch.current || saving || !candidate.trim()) return
    setSaving(true)
    setSaved(null)
    try {
      const answer = await api.save({ observationId: observation.id, pageEpoch: observation.epoch,
        candidate: candidate.trim(), page: observation.page, context: observation.context })
      if (mounted.current && observation.epoch === epoch.current) setSaved(answer.status)
    } catch (error) { if (mounted.current) setError(siteAgentFailure(error)) }
    finally { if (mounted.current) setSaving(false) }
  }, [api, observation, saving])
  const value = { enabled, canTeach: (admission ?? pilot.data)?.canTeach === true,
    procedureCandidate, mode, setMode, show,
    fallbackOpen, closeFallback, registerRail, messages, busy, error, send, stop, replaceMessages, prependMessages,
    canSend: enabled && !busy && sessionCanSend,
    screenshot, saveProcedure, saving, saved }
  return <SiteAgentContext.Provider value={value}>
    <SiteAgentDrawerContext.Provider value={transport ? null : drawer}>{children}</SiteAgentDrawerContext.Provider>
  </SiteAgentContext.Provider>
}
