import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Switch, TextInput, View } from 'react-native'
import {
  AGENT_CARD_DEFAULT_INPUT_MAX_CHARS,
  AGENT_CARD_OWN_ANSWER_MAX_CHARS,
  AgentCardPresenterSchema,
  AgentCardRespondResultSchema,
  agentCardFieldIsVisible,
  choiceAllowsOwnAnswer,
  findQuickAnswerChoice,
  integrationActionHref,
  type AgentCardPresenter,
  type PresentedAgentCardBlock,
} from '@nessie/schemas/chat-cards'
import { CardButton, CardPanel, CardText, WebCardButton, cardStyles, openCardLink } from './CardControls'
import { ChatAttachment, ChatSheet } from './ConversationMedia'
import type { CardTheme } from './card-theme'
import { agentCardForm, cardField, cardPressBody, chooseCardAnswer, chosenValues, requiresWebAgentCard, typeCardAnswer,
  type CardAction, type CardAnswer, type CardForm, type CardRecord } from './card-model'
import type { ChatSession } from './session'
import { chatText } from './strings'

type AgentCardPresentationProps = {
  palette: CardTheme
  navigate: (path: string) => void
  openInWeb?: () => void
  renderMarkdown?: (text: string) => ReactNode
}
type AgentCardProps = AgentCardPresentationProps & { session: ChatSession; cardId: string; message: CardRecord }
type Query = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; card: AgentCardPresenter }
type InputBlock = Extract<PresentedAgentCardBlock, { type: 'input' }>
const diagramStatus = { ready: 'Ready', needs_setup: 'Needs setup', unverified: 'Unverified' } as const

export function AndroidAgentCard({ session, cardId, message, palette, ...presentation }: AgentCardProps) {
  const [query, setQuery] = useState<Query>({ kind: 'loading' })
  const revision = useRef(0)
  const { id, threadId } = message
  const path = '/api/v1/agents/agent-cards/' + cardId
  const read = useCallback(async () => {
    const current = ++revision.current
    try {
      const parsed = AgentCardPresenterSchema.safeParse(await session.get(path))
      if (revision.current !== current) return
      const card = parsed.success ? parsed.data : undefined
      setQuery(card?.cardId === cardId && card.messageId === id && card.threadId === threadId
        ? { kind: 'ready', card } : { kind: 'error' })
    } catch {
      if (revision.current === current) setQuery({ kind: 'error' })
    }
  }, [cardId, id, path, session, threadId])
  useEffect(() => {
    void read()
    return () => { revision.current += 1 }
  }, [read])
  if (query.kind === 'ready' && query.card.status === 'cancelled' && query.card.service?.key === 'mail') return null
  return <CardPanel palette={palette}>
    {query.kind === 'loading' ? <ActivityIndicator color={palette.link} /> : null}
    {query.kind === 'error' ? <>
      <View accessibilityRole="alert">
        <CardText palette={palette} semantic="danger">{chatText(palette, 'Could not load this card.')}</CardText>
      </View>
      <CardButton palette={palette} label={chatText(palette, 'Try again')} onPress={() => {
        setQuery({ kind: 'loading' })
        void read()
      }} />
      <WebCardButton palette={palette} open={presentation.openInWeb} />
    </> : null}
    {query.kind === 'ready' ? <AgentCardFormView key={query.card.action + '/' + query.card.status}
      card={query.card} session={session} path={path} refresh={read} palette={palette} {...presentation} /> : null}
  </CardPanel>
}

function cardStatus(card: AgentCardPresenter, palette: CardTheme) {
  const status = card.status
  if (status === 'resolved') return chatText(palette, card.chatAnswer ? 'Answered in chat' : 'Answered')
  if (status === 'cancelled') return chatText(palette, card.chatAnswer ? 'Closed in chat' : 'Cancelled')
  if (status === 'expired') return chatText(palette, 'Expired')
  return chatText(palette, 'Waiting for an answer')
}

function AgentCardFormView({ card, session, path, refresh, palette, navigate, openInWeb,
  renderMarkdown }: AgentCardPresentationProps & {
  card: AgentCardPresenter; session: ChatSession; path: string; refresh: () => Promise<void>
}) {
  const [form, setForm] = useState(() => agentCardForm(card))
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<CardAction | null>(null)
  const [issue, setIssue] = useState(false)
  const [fieldIssues, setFieldIssues] = useState<Record<string, 'Required' | 'Check this field.'>>({})
  const pressing = useRef(false)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  const supported = !requiresWebAgentCard(card)
  const open = card.status === 'open'
  const canRespond = supported && open && card.action === 'respond'
  const disabled = !canRespond || busy
  const submit = card.actions.find(action => action.submits && !action.href)
  const quick = submit && open ? findQuickAnswerChoice(card.blocks) : null
  const values = open ? form.values : card.resolution?.values ?? {}
  const ownAnswers = open ? form.ownAnswers : card.resolution?.ownAnswers ?? {}
  const receipt = card.chatAnswer ?? card.resolution
  const actionLabel = card.chatAnswer ? undefined : card.resolution?.actionLabel
  const receiptTime = receipt?.at ? new Date(receipt.at) : undefined
  const setAnswer = (key: string, next: CardForm) => {
    setForm(next)
    setIssue(false)
    setFieldIssues(current => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)))
  }

  const press = async (action: CardAction, answers: CardForm) => {
    if (!canRespond || pressing.current || !alive.current) return
    if (action.href && !action.submits && !action.collectsValues) { navigate(action.href); return }
    const { body, missing, invalid } = cardPressBody(card, action, answers)
    if (!body) {
      setFieldIssues(Object.fromEntries([
        ...missing.map(key => [key, 'Required'] as const),
        ...invalid.map(key => [key, 'Check this field.'] as const),
      ]))
      setIssue(missing.length === 0 && invalid.length === 0)
      return
    }
    pressing.current = true
    setIssue(false)
    setFieldIssues({})
    setBusy(true)
    try {
      const response = AgentCardRespondResultSchema.safeParse(await session.request(path + '/respond', 'POST', body))
      if (!alive.current) return
      if (response.success && response.data.cardId === card.cardId && response.data.status === 'open') {
        openInWeb?.()
        return
      }
      setForm(current => ({ ...current, secrets: {} }))
      await refresh()
    } catch {
      if (alive.current) setIssue(true)
    } finally {
      pressing.current = false
      if (alive.current) setBusy(false)
    }
  }

  const requestPress = (action: CardAction, answers = form) => {
    if (disabled || pressing.current) return
    if (action.style !== 'danger') { void press(action, answers); return }
    setConfirmation(action)
  }
  const markdown = (text: string) => renderMarkdown?.(text) ?? <CardText palette={palette}>{text}</CardText>
  const choice = (block: Extract<PresentedAgentCardBlock, { type: 'choice' }>) => {
    const selected = chosenValues(cardField(values, block.key))
    const own = cardField(ownAnswers, block.key) ?? ''
    const single = block.mode === 'single'
    const immediate = quick?.key === block.key ? submit : undefined
    return <View style={cardStyles.column}>
      <CardText palette={palette} tone="title">{block.label}</CardText>
      {block.options.filter(option => open || selected.includes(option.value)).map(option =>
        <CardButton key={option.value} palette={palette} label={option.label} description={option.description}
          role={immediate ? 'button' : single ? 'radio' : 'checkbox'}
          selected={selected.includes(option.value)} disabled={disabled} onPress={() => {
            const next = chooseCardAnswer(block, form, option.value)
            setAnswer(block.key, next)
            if (immediate) requestPress(immediate, next)
          }} />)}
      {open && choiceAllowsOwnAnswer(block) ? <>
        <CardEntry palette={palette} label={chatText(palette, 'Your own answer')} disabled={disabled}
          placeholder={chatText(palette, 'Your own answer')} value={own} maxLength={AGENT_CARD_OWN_ANSWER_MAX_CHARS}
          onChange={text => setAnswer(block.key, typeCardAnswer(block, form, text))} />
        {immediate ? <CardButton palette={palette} label={chatText(palette, 'Send')} disabled={disabled || !own.trim()}
          onPress={() => requestPress(immediate)} /> : null}
      </> : own ? <CardText palette={palette}>{own}</CardText> : null}
    </View>
  }

  function render(block: PresentedAgentCardBlock, index: number): ReactNode {
    if (!agentCardFieldIsVisible(block, values)) return null
    const key = 'key' in block ? block.key : String(index)
    let content: ReactNode
    switch (block.type) {
      case 'text': content = markdown(block.markdown); break
      case 'fields': content = block.items.map((item, row) => <View style={cardStyles.row} key={row}>
        <CardText palette={palette} tone="caption">{item.label}</CardText>
        <CardText palette={palette}>{item.value}</CardText>
      </View>); break
      case 'chips': content = <>
        {block.label ? <CardText palette={palette} tone="title">{block.label}</CardText> : null}
        <CardText palette={palette}>{block.items.join(' · ')}</CardText>
      </>; break
      case 'details': content = <CardDisclosure label={block.summary} palette={palette}>
        {block.blocks.map(render)}
      </CardDisclosure>; break
      case 'diagram': {
        const labels = new Map(block.nodes.map(node => [node.id, node.label]))
        content = <>
          {block.nodes.map(node => <View key={node.id} style={cardStyles.column}>
            <CardText palette={palette} tone="title">{node.label}</CardText>
            <CardText palette={palette} tone="caption" semantic={node.status === 'ready' ? undefined : 'warning'}>
              {chatText(palette, diagramStatus[node.status])}
            </CardText>
            <CardText palette={palette}>{node.detail}</CardText>
          </View>)}
          {block.edges.map((edge, row) => <View key={row} style={cardStyles.column}>
            <CardText palette={palette} tone="title">{edge.label}</CardText>
            <CardText palette={palette} tone="caption">{labels.get(edge.from)} → {labels.get(edge.to)}</CardText>
            <CardText palette={palette} tone="caption" semantic={edge.status === 'ready' ? undefined : 'warning'}>
              {chatText(palette, diagramStatus[edge.status])}
            </CardText>
            <CardText palette={palette}>{edge.detail}</CardText>
          </View>)}
        </>
        break
      }
      case 'image': content = <>
        <ChatAttachment api={session} palette={palette} onOpenInWeb={openInWeb} file={{
          id: block.attachmentId, filename: block.alt, mime: 'image/*', hasThumbnail: true,
        }} />
        {block.caption ? <CardText palette={palette} tone="caption">{block.caption}</CardText> : null}
      </>; break
      case 'link': {
        const href = integrationActionHref(block.href, 'integration')
        content = href ? <CardButton palette={palette} label={block.label} role="link"
          onPress={() => openCardLink(href, openInWeb)} /> : <CardText palette={palette}>{block.label}</CardText>
        break
      }
      case 'choice': content = choice(block); break
      case 'secret': content = <>
        <CardText palette={palette} tone="title">{block.label}</CardText>
        <CardText palette={palette} tone="caption">{block.destinationLabel}</CardText>
        {block.help ? <CardText palette={palette} tone="caption">{block.help}</CardText> : null}
        {open ? <CardEntry palette={palette} label={block.label} secret disabled={disabled} maxLength={8192}
          value={cardField(form.secrets, block.key) ?? ''}
          onChange={value => setAnswer(key, { ...form, secrets: { ...form.secrets, [key]: value } })} />
          : <CardText palette={palette}>{chatText(palette,
            card.resolution?.secrets[block.key] === 'provided' ? 'Provided' : 'Not provided')}</CardText>}
      </>; break
      case 'input':
        content = <CardInput block={block} palette={palette} value={cardField(values, key)}
          disabled={disabled} settled={!open}
          onChange={value => setAnswer(key, { ...form, values: { ...form.values, [key]: value } })} />
        break
      case 'portrait': return null // The browser owns preview, confirmation and generation.
    }
    const error = cardField(fieldIssues, key)
    return <View style={cardStyles.column} key={key}>
      {content}
      {error ? <View accessibilityRole="alert"><CardText palette={palette} tone="caption" semantic="danger">
        {chatText(palette, error)}
      </CardText></View> : null}
    </View>
  }

  return <>
    {card.message ? markdown(card.message) : null}
    {card.service?.label ? <CardText palette={palette} tone="caption">{card.service.label}</CardText> : null}
    <CardText palette={palette} tone="title">{card.title}</CardText>
    {card.subtitle ? <CardText palette={palette}>{card.subtitle}</CardText> : null}
    <CardText palette={palette} tone="caption" semantic={card.status === 'expired' ? 'warning' : undefined}>
      {cardStatus(card, palette)}
    </CardText>
    {open && card.action === 'none' && card.waitingFor.length ? <CardText palette={palette} tone="caption">
      {card.waitingFor.join(', ')}
    </CardText> : null}
    {receipt ? <View style={cardStyles.row}>
      {actionLabel ? <CardText palette={palette}>{actionLabel}</CardText> : null}
      {receipt.byName ? <CardText palette={palette} tone="caption">{receipt.byName}</CardText> : null}
      {receiptTime && Number.isFinite(receiptTime.getTime()) ? <CardText palette={palette} tone="caption">
        {receiptTime.toLocaleTimeString(palette.language ?? undefined, { hour: 'numeric', minute: '2-digit' })}
      </CardText> : null}
    </View> : null}
    {supported ? card.blocks.map(render) : <WebCardButton palette={palette} open={openInWeb} />}
    {canRespond ? <View style={cardStyles.row}>
      {card.actions.filter(action => !quick || action !== submit).map(action => <CardButton key={action.key}
        palette={palette} label={action.label} primary={action.style === 'primary'} disabled={busy}
        semantic={action.style === 'danger' ? 'danger' : undefined}
        onPress={() => requestPress(action)} />)}
      {busy ? <ActivityIndicator color={palette.link} /> : null}
    </View> : null}
    {confirmation ? <ChatSheet title={confirmation.label} palette={palette}
      closeLabel={chatText(palette, 'Cancel')} close={() => setConfirmation(null)}>
      <CardButton palette={palette} label={confirmation.label} semantic="danger" onPress={() => {
        setConfirmation(null)
        void press(confirmation, form)
      }} />
    </ChatSheet> : null}
    {issue ? <View style={cardStyles.column} accessibilityRole="alert">
      <CardText palette={palette} semantic="danger">
        {chatText(palette, 'Could not complete this action. Check the details and try again.')}
      </CardText>
      <WebCardButton palette={palette} open={openInWeb} />
    </View> : null}
  </>
}

function CardDisclosure({ label, palette, children }: { label: string; palette: CardTheme; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  return <View style={cardStyles.column}>
    <CardButton label={label} palette={palette} expanded={expanded} onPress={() => setExpanded(current => !current)} />
    {expanded ? children : null}
  </View>
}

function CardInput({ block, palette, value, disabled, settled, onChange }: { block: InputBlock; palette: CardTheme;
  value?: CardAnswer; disabled: boolean; settled: boolean; onChange: (next: CardAnswer) => void }) {
  const [expanded, setExpanded] = useState(false)
  if (block.input === 'checkbox') return <View style={cardStyles.row}>
    <CardText palette={palette}>{block.label}</CardText>
    <Switch accessibilityLabel={block.label} value={value === true} onValueChange={onChange} disabled={disabled}
      trackColor={{ false: palette.divider, true: palette.link }}
      thumbColor={value === true ? palette.surface : palette.textMuted} />
  </View>
  const option = block.options?.find(item => item.value === value)
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return <View style={cardStyles.column}>
    <CardText palette={palette} tone="title">{block.label}</CardText>
    {settled ? <CardText palette={palette}>{option?.label ?? text}</CardText>
      : block.input === 'select' ? <>
        <CardButton label={option?.label ?? chatText(palette, 'Select')} palette={palette}
          accessibilityLabel={`${block.label}, ${option?.label ?? chatText(palette, 'Select')}`}
          disabled={disabled} expanded={expanded} onPress={() => setExpanded(current => !current)} />
        {expanded ? <>
          <CardButton palette={palette} label={chatText(palette, 'Select')} disabled={disabled}
            onPress={() => { onChange(''); setExpanded(false) }} />
          {block.options?.map(item => <CardButton key={item.value} palette={palette} label={item.label} role="radio"
            selected={option?.value === item.value} disabled={disabled} onPress={() => {
              onChange(item.value)
              setExpanded(false)
            }} />)}
        </> : null}
      </> : <CardEntry palette={palette} label={block.label} disabled={disabled} value={text} onChange={onChange}
        placeholder={block.placeholder ?? (block.input === 'date' ? 'YYYY-MM-DD' : undefined)}
        maxLength={block.input === 'date' ? 10 : block.maxLength ?? AGENT_CARD_DEFAULT_INPUT_MAX_CHARS}
        multiline={block.input === 'textarea'} numeric={block.input === 'number'} />}
  </View>
}

function CardEntry({ palette, label, value, placeholder, disabled, maxLength, secret, multiline, numeric,
  onChange }: { palette: CardTheme; label: string; value: string; placeholder?: string; disabled: boolean;
  maxLength: number; secret?: boolean; multiline?: boolean; numeric?: boolean; onChange: (value: string) => void }) {
  const [focused, setFocused] = useState(false)
  return <TextInput accessibilityLabel={label} accessibilityState={{ disabled }} style={[cardStyles.input,
    { color: disabled ? palette.textMuted : palette.text,
      borderColor: focused && !disabled ? palette.link : palette.divider, backgroundColor: palette.controlSurface }]}
    value={value} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChangeText={onChange}
    autoCorrect={secret ? false : undefined} editable={!disabled}
    placeholder={placeholder} placeholderTextColor={palette.textMuted} maxLength={maxLength}
    cursorColor={palette.link} selectionColor={palette.contentSelection} selectionHandleColor={palette.link}
    underlineColorAndroid="transparent"
    autoCapitalize={secret || numeric ? 'none' : undefined} secureTextEntry={secret}
    autoComplete={secret ? 'off' : undefined} importantForAutofill={secret ? 'no' : undefined}
    keyboardType={numeric ? 'numeric' : 'default'} multiline={multiline} />
}
