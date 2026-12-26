import {
  appendSiteAgentProgress, appendSiteAgentReply, retireSiteAgentConversation, siteAgentRefusal,
  type SiteAgentFailure,
} from '../../../../admin/src/lib/site-agent-conversation'
import type { CoreService, CoreServiceContext } from '../contract'
import { pathnameOf } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import { menuSlotOf } from '../navigation/menu-slots'
import type { NavEntry } from '../navigation/presenter'
import { fieldsOf, readData, ReadRefusedError, textOf, type Fields } from '../navigation/read'
import { stackOf, topOf } from '../navigation/reducer'
import { activeVisit, HOME_SCREEN } from '../navigation/scene'
import { SessionEndedError } from '../session/request'
import {
  AssistantTools, isActionName, offersAssistant, type Action, type ActionName, type ActionOutcome,
} from './assistant-page'
import { NOTHING, type AssistantState, type AssistantView } from './assistant-state'
import { PageHelps, type HelpCatalog } from './page-help'
import type { Report } from './pulse'

export type AssistantCore = {
  navigation: Pick<AppCore['navigation'], 'getView' | 'getLocale' | 'subscribe'>
  store: Pick<AppCore['store'], 'restore'>
  owner(key: string): string | null
  back(): boolean
}

export type { AssistantState }

type Message = Parameters<typeof retireSiteAgentConversation>[0][number]
type Goal = Parameters<typeof retireSiteAgentConversation>[1]
type Progress = Parameters<typeof appendSiteAgentProgress>[0]
type Page = NonNullable<ReturnType<AssistantTools['page']>>
type Result = ActionOutcome & { name: ActionName }
/** The page and the messages one answer was given for. A saved procedure names exactly these. */
type Observation = { id: string; page: Page; context: { messages: Message[]; result: Result | null } }

type Parts = {
  /** Hands the state to the native screens, as JSON. */
  send(state: string): void
  wait(milliseconds: number): Promise<void>
  uuid(): string
  helpWords: HelpCatalog
  report: Report
}

const API = '/api/site-agent'
const HELP = '/api/v1/identity/nessie-help'
/** The limits of a browser window (`admin/src/providers/SiteAgentProvider.tsx`). */
const MOST_ROUNDS = 24
const MOST_MESSAGES = 20
const MOST_CHARACTERS = 4_000
const AFTER_ACTION_MS = 350
/** The sheet has closed before a page opens, so a sheet that opens by itself finds nothing in its way. */
const SHEET_MS = 450

const failureOf = (error: unknown): SiteAgentFailure =>
  error instanceof ReadRefusedError ? siteAgentRefusal(error.status, error.code) : 'connection'

const answerOf = (data: unknown) => {
  const answer = fieldsOf(data)
  const { action, continuation, reply } = answer
  if (typeof reply !== 'string') throw new Error('The assistant answered in a form this app does not know.')
  const { name, arguments: input } = fieldsOf(action)
  return {
    reply, continuation, candidate: textOf(answer.procedureCandidate) || null,
    observation: textOf(answer.observationId),
    epoch: textOf(answer.pageEpoch), instance: textOf(answer.pageInstanceId), canTeach: answer.canTeach === true,
    waits: answer.turnState === 'needs_input',
    action: action === undefined ? null : { name: textOf(name), arguments: fieldsOf(input) },
  }
}

/**
 * The Nessie assistant of the native apps (docs/standards/help-and-navigation.md). It follows the web's
 * rounds: say which screen is open, ask, do the one thing the answer names, ask again. It belongs to the
 * signed-in session and to no screen, so it goes on while its sheet is closed and while pages change.
 */
export class Assistant {
  private core: AssistantCore | null = null
  private context: CoreServiceContext | null = null
  private readonly tools: AssistantTools
  private state = NOTHING
  private sent = ''
  private turn: AbortController | null = null
  /** The open screen. It changes with every page, and whatever was read for the last one ends with it. */
  private epoch = ''
  private instance = ''
  private place = ''
  private inference: Message[] = []
  private awaiting = false
  private observation: Observation | null = null
  private pageSync: Promise<unknown> = Promise.resolve()
  /** The assistant put its own sheet away to open a page, so it comes back when the turn ends. */
  private reopens = false
  private asking = false
  private readonly helps: PageHelps
  private lastMessage = 0

  constructor(private readonly parts: Parts) {
    this.helps = new PageHelps(parts.helpWords, parts.report)
    this.tools = new AssistantTools({
      read: async query => {
        const found = await this.read(`${HELP}?${new URLSearchParams(query).toString()}`)
        return found as Awaited<ReturnType<ConstructorParameters<typeof AssistantTools>[0]['read']>>
      },
      language: () => this.core?.navigation.getLocale() ?? 'en-GB',
    })
  }

  attach(core: AssistantCore): void { this.core = core }

  readonly service: CoreService = { name: 'assistant', start: context => {
    const { core } = this
    if (!core) throw new Error('The assistant starts before the core whose pages it opens.')
    this.context = context
    this.instance = this.parts.uuid()
    this.state = { ...NOTHING, session: context.session().generation }
    this.arrive()
    const stops = [
      core.navigation.subscribe(() => this.arrive()),
      context.onForeground(foreground => {
        if (!foreground) {
          this.helps.trim()
          return
        }
        if (!this.state.enabled) this.admission()
      }),
    ]
    this.admission()
    return () => {
      for (const stop of stops) stop()
      this.end()
    }
  } }

  /** What a person did in the sheet or in a bar, as JSON. */
  readonly receive = (owner: string, value: string): void => {
    const request = fieldsOf(JSON.parse(value) as unknown)
    // A sheet of the last session may still be closing.
    if (!this.context || request.session !== this.state.session) return
    switch (request.do) {
      case 'open': return this.show(request.view === 'help' ? 'help' : 'chat')
      case 'close': return this.close()
      case 'send': return void this.ask(textOf(request.text))
      case 'stop': return this.stop()
      case 'save': return void this.save()
      case 'retry': return void this.reconnect()
      case 'helps': return this.nameHelp(owner, request.topic)
      default: this.parts.report(new Error('A native screen asked the assistant for something it does not do.'))
    }
  }

  /** Which help a screen has, where its address does not say. Without a topic the address decides again. */
  readonly nameHelp = (owner: string, topic: unknown): void => {
    if (this.context && this.helps.name(owner, topic)) this.publish()
  }

  // Whether this person has the assistant.

  private admission(): void {
    if (this.asking) return
    this.asking = true
    const { context } = this
    this.read(`${API}/pilot`).then(data => {
      if (this.context !== context) return
      const pilot = fieldsOf(data)
      this.change({ enabled: pilot.enabled === true, canTeach: pilot.canTeach === true })
    }).catch((error: unknown) => {
      // Without an answer there is no trace of an assistant. The next time the app comes to the front asks again.
      if (!(error instanceof SessionEndedError)) this.parts.report(error)
    }).finally(() => {
      this.asking = false
      if (this.context === context) this.publish()
    })
  }

  private async reconnect(): Promise<void> {
    const { context, core } = this
    if (!context || !core) return
    this.change({ failure: null })
    try { await core.store.restore(context.session().slot) } catch (error) { this.parts.report(error) }
    if (this.context === context) this.admission()
  }

  private end(): void {
    this.turn?.abort()
    this.turn = null
    this.context = null
    this.inference = []
    this.awaiting = false
    this.observation = null
    this.asking = false
    this.reopens = false
    this.place = ''
    this.helps.forget()
    this.state = NOTHING
    this.publish()
  }

  // The sheet.

  private show(open: AssistantView): void {
    if (open === 'chat' ? !this.state.enabled : !this.hasHelp()) return
    this.reopens = false
    this.change({ open })
  }

  private hasHelp(): boolean {
    const { front, help } = this.state
    return front !== null && Object.hasOwn(help, front)
  }

  private close(): void {
    this.reopens = false
    this.change({ open: null })
  }

  private async putAway(): Promise<void> {
    if (this.state.open === null) return
    this.reopens = true
    this.change({ open: null })
    await this.parts.wait(SHEET_MS)
  }

  // The open screen.

  private entry(): NavEntry | null {
    return this.core ? activeVisit(this.core.navigation.getView().state) : null
  }

  private arrive(): void {
    const entry = this.entry()
    const place = entry ? `${entry.key} ${entry.address}` : ''
    if (place !== this.place) {
      this.place = place
      this.epoch = this.parts.uuid()
      this.observation = null
      this.inference = this.awaiting || this.turn
        ? this.inference.filter(message => message.role === 'user') : []
      // Whatever led here, a sheet of the last screen does not follow. The assistant has put its own away.
      this.state = { ...this.state, candidate: null, saved: null, open: null }
      if (this.turn) this.tellPage()
    }
    this.publish()
  }

  /** An answer that is still on its way was asked for another screen, and the server gives it up. */
  private tellPage(): void {
    const page = this.page()
    if (!page) return
    this.pageSync = this.pageSync.catch(() => undefined).then(() => this.post('page', {
      pageEpoch: page.epoch, routeTemplate: page.routeTemplate, instanceId: page.instanceId,
    }))
    // The round that waits for it says what went wrong.
    this.pageSync.catch(() => undefined)
  }

  private page(): Page | null {
    const entry = this.entry()
    return entry ? this.tools.page(entry.address, this.epoch, this.instance) : null
  }

  private ownerOf(entry: NavEntry): string | null {
    const path = pathnameOf(entry.address)
    const slot = entry.presenter === 'menu' && !entry.missing ? menuSlotOf(path) : null
    return slot ?? this.core?.owner(entry.key) ?? (path === '/channels' ? this.core?.owner(HOME_SCREEN) ?? null : null)
  }

  // A turn.

  private async ask(text: string): Promise<void> {
    const content = text.trim().slice(0, MOST_CHARACTERS)
    if (!this.state.enabled || this.turn || !content) return
    const turn = new AbortController()
    this.turn = turn
    this.reopens = false
    // The question names its screen itself, so an earlier message about the screen may be lost.
    this.pageSync = this.pageSync.catch(() => undefined)
    const goal: Goal = { role: 'user', content }
    this.say(goal, { busy: true, failure: null, saved: null })
    try {
      const failure = await this.rounds(goal, turn)
      if (this.turn === turn && failure) this.change({ failure })
    } catch (error) {
      if (this.turn === turn && !(error instanceof SessionEndedError)) {
        this.change({ failure: failureOf(error) })
      }
    } finally {
      if (this.turn === turn) {
        this.turn = null
        const open = this.reopens ? 'chat' : this.state.open
        this.reopens = false
        this.change({ busy: false, open })
      }
    }
  }

  private async rounds(goal: Goal, turn: AbortController): Promise<SiteAgentFailure | null> {
    const conversation = [...(this.awaiting ? this.inference : []), goal].slice(-MOST_MESSAGES)
    this.awaiting = false
    let { epoch } = this
    let continuation: unknown
    let result: Result | undefined
    let progress: Progress = []
    for (let round = 0; round < MOST_ROUNDS; round += 1) {
      if (epoch !== this.epoch) {
        retireSiteAgentConversation(conversation, goal)
        result = undefined
        epoch = this.epoch
      }
      await this.pageSync
      if (this.turn !== turn) return null
      if (epoch !== this.epoch) continue
      const page = this.page()
      // The person went on to a screen the assistant is kept away from.
      if (!page) return 'service'
      const context = { messages: [...conversation], result: result ?? null }
      let answer: ReturnType<typeof answerOf>
      try {
        answer = answerOf(await this.post('chat', {
          page, ...(continuation ? { continuation } : {}), locale: this.core?.navigation.getLocale(),
          messages: context.messages, ...(progress.length ? { progress } : {}), ...(result ? { result } : {}),
        }, turn.signal))
      } catch (error) {
        const abandoned = error instanceof ReadRefusedError && error.code === 'SITE_AGENT_ROUND_ABANDONED'
        if (this.turn !== turn) return null
        if (!abandoned && epoch === this.epoch) throw error
        result = undefined
        continue
      }
      if (this.turn !== turn) return null
      continuation = answer.continuation
      if (answer.epoch !== this.epoch || answer.instance !== this.instance) {
        result = undefined
        continue
      }
      this.observation = answer.canTeach ? { id: answer.observation, page, context } : null
      const candidate = answer.canTeach ? answer.candidate : null
      if (answer.reply.trim()) {
        const reply = { role: 'assistant' as const, content: answer.reply.slice(0, MOST_CHARACTERS) }
        appendSiteAgentReply(conversation, reply)
        this.say(reply, { candidate })
      } else this.change({ candidate })
      this.inference = [...conversation]
      const { action } = answer
      if (!action) {
        this.awaiting = answer.waits
        if (!answer.waits) this.inference = []
        return null
      }
      const outcome: ActionOutcome = isActionName(action.name)
        ? await this.act({ name: action.name, arguments: action.arguments }, turn)
        : { status: 'unsupported', error: 'unknown_tool' }
      if (this.turn !== turn) return null
      await this.parts.wait(AFTER_ACTION_MS)
      if (this.turn !== turn) return null
      const next = this.page()
      const name = isActionName(action.name) ? action.name : 'page_tool_execute'
      if (next) {
        progress = appendSiteAgentProgress(progress, {
          fromRouteTemplate: page.routeTemplate, toRouteTemplate: next.routeTemplate, action: name,
          status: outcome.status,
        })
      }
      result = epoch === this.epoch ? { name, ...outcome } : undefined
    }
    return 'connection'
  }

  /** Does the one thing the answer asked for, and says it happened only when it did. */
  private async act(action: Action, turn: AbortController): Promise<ActionOutcome> {
    if (action.name === 'help_show') return this.showHelp(action.arguments)
    if (action.name === 'page_back') return this.move(turn, () => { this.core?.back() })
    const { open, ...outcome } = await this.tools.execute(action.arguments)
    // Being there already is what was asked for.
    const here = pathnameOf(this.entry()?.address ?? '')
    if (open === undefined || this.turn !== turn || pathnameOf(open) === here) return outcome
    const moved = await this.move(turn, () => { this.context?.navigation.open(open) })
    return moved.status === 'dispatched' ? outcome : moved
  }

  private showHelp({ mode }: Fields): ActionOutcome {
    if (mode === 'chat') this.show('chat')
    else {
      if (!this.hasHelp()) return { status: 'unsupported', error: 'help_unavailable' }
      this.show('help')
    }
    return { status: 'dispatched' }
  }

  private async move(turn: AbortController, go: () => void): Promise<ActionOutcome> {
    const { place } = this
    await this.putAway()
    if (this.turn !== turn) return { status: 'failed', error: 'cancelled' }
    if (this.place !== place) return { status: 'failed', error: 'stale_page' }
    go()
    // The history has changed by now, or the app had nowhere to go.
    return this.place === place ? { status: 'failed', error: 'navigation_unavailable' } : { status: 'dispatched' }
  }

  private stop(): void {
    this.turn?.abort()
    this.turn = null
    this.reopens = false
    this.inference = []
    this.awaiting = false
    this.change({ busy: false })
  }

  // What the assistant learned.

  private async save(): Promise<void> {
    const { context, observation } = this
    const { candidate, saving } = this.state
    if (!context || !observation || !candidate || saving) return
    this.change({ saving: true, saved: null })
    try {
      const answer = fieldsOf(await this.post('procedures', {
        observationId: observation.id, pageEpoch: observation.page.epoch, candidate, page: observation.page,
        context: observation.context,
      }))
      if (this.observation === observation) this.change({ saved: answer.status === 'saved' ? 'saved' : 'refused' })
    } catch (error) {
      if (this.context === context && !(error instanceof SessionEndedError)) {
        this.change({ failure: failureOf(error) })
      }
    } finally {
      if (this.context === context) this.change({ saving: false })
    }
  }

  // Everything that leaves this file.

  private read(path: string): Promise<unknown> {
    if (!this.context) return Promise.reject(new SessionEndedError())
    return readData(this.context.request, path)
  }

  private post(route: 'page' | 'chat' | 'procedures', body: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!this.context) return Promise.reject(new SessionEndedError())
    return readData(this.context.request, `${API}/${route}`, { method: 'POST', body, ...(signal ? { signal } : {}) })
  }

  private say({ role, content }: Message, next: Partial<AssistantState>): void {
    this.lastMessage += 1
    const messages = [...this.state.messages, { id: this.lastMessage, role, content }].slice(-MOST_MESSAGES)
    this.change({ ...next, messages })
  }

  private change(next: Partial<AssistantState>): void {
    if (!this.context) return
    this.state = { ...this.state, ...next }
    this.publish()
  }

  /** Works out the screens again: a session names its screen only after the core has admitted it. */
  private publish(): void {
    if (this.context && this.core) {
      const { state } = this.core.navigation.getView()
      const front = activeVisit(state)
      const shown = state.tabs.flatMap(tab => stackOf(state, tab.key))
        // On a wide display the list of rooms is a column, and is a page only while nothing else is open.
        .filter(entry => !state.layout.besideList || pathnameOf(entry.address) !== '/channels'
          || entry === topOf(state))
        .flatMap(entry => {
          const owner = this.ownerOf(entry)
          return owner === null ? [] : [{ owner, address: entry.address }]
        })
      const locale = this.core.navigation.getLocale(), { me } = this.context.session()
      this.state = {
        ...this.state, front: front ? this.ownerOf(front) : null,
        offered: this.state.enabled
          ? [...new Set(shown.filter(({ address }) => offersAssistant(address)).map(({ owner }) => owner))] : [],
        help: Object.fromEntries(shown.flatMap(({ address, owner }) => {
          const help = this.helps.of(owner, address, locale, me)
          return help ? [[owner, help]] : []
        })),
      }
    }
    const json = JSON.stringify(this.state)
    if (json === this.sent) return
    this.sent = json
    this.parts.send(json)
  }
}
