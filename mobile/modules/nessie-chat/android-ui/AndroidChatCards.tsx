import { useMemo, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { NessieConversationRow, NessieErrorState, NessieSpinner } from '@nessie/mobile-ui'
import type { BasicChatSurface, IntegrationChatResult, IntegrationUiCard } from '@nessie/schemas/chat-cards'
import { conversationRow } from './agent-conversations'
import { roomThreadPath } from './conversation-model'
import type { ConversationPlace } from './conversation-move'
import { useChatForeground } from './foreground'
import { useConversationRecord } from './useConversationActivity'
import { AndroidAgentCard } from './AndroidAgentCard'
import { CardButton, CardPanel, CardText, WebCardButton, cardStyles, openCardLink } from './CardControls'
import { cardTheme, type CardSemanticColor, type CardTheme } from './card-theme'
import { messageCardPresentation, messageCardTarget, type CardPalette, type CardRecord } from './card-model'
import type { ChatSession } from './session'
import { chatText } from './strings'

type ChatCardsProps = {
  session: ChatSession
  palette: CardPalette
  channel: CardRecord
  message: CardRecord
  dmAgentId?: string
  revision?: number
  navigate: (path: string) => void
  presentMessage: (target: string) => void
  renderMarkdown?: (text: string) => ReactNode
}

export function AndroidChatCards({ session, palette: publisherPalette, channel, message, navigate, presentMessage,
  renderMarkdown, dmAgentId, revision }: ChatCardsProps) {
  const palette = useMemo(() => cardTheme(publisherPalette), [publisherPalette])
  const presentation = useMemo(() => messageCardPresentation(message, channel.id, dmAgentId),
    [message, channel.id, dmAgentId])
  if (!presentation) return null
  const { cardId, components, needsWeb, results } = presentation
  if (!needsWeb && !components?.length) return null
  const target = messageCardTarget(channel.id, message)
  const openInWeb = target ? () => presentMessage(target) : undefined
  return <View style={cardStyles.column}>
    {components?.map(component => {
      if (component === 'Conversation' && presentation.reference) {
        return <ConversationReference key={presentation.reference.threadId} session={session}
          place={presentation.reference} revision={revision} palette={publisherPalette} navigate={navigate} />
      }
      if (component === 'AgentCard' && cardId) {
        return <AndroidAgentCard key={session.generation + '/' + cardId} session={session} cardId={cardId}
          palette={palette} message={message} navigate={navigate}
          openInWeb={openInWeb} renderMarkdown={renderMarkdown} />
      }
      if (component === 'IntegrationResults') {
        return <IntegrationResults key={component} results={results} palette={palette}
          externalAgent={channel.systemChannelType === 'external_agent' && message.role === 'assistant'}
          navigate={navigate} openInWeb={openInWeb} />
      }
      return null
    })}
    {needsWeb ? <WebCardButton palette={palette} open={openInWeb} /> : null}
  </View>
}

function ConversationReference({ place, session, palette, navigate, revision = 0 }:
  Pick<ChatCardsProps, 'session' | 'palette' | 'navigate' | 'revision'> & { place: ConversationPlace }) {
  const active = useChatForeground()
  const { item, retry } = useConversationRecord(session, place.agentId, place.channelId, place.threadId,
    active, revision)
  if (item === undefined) return <NessieSpinner />
  if (!item) return <NessieErrorState layout="inline" message={chatText(palette, 'Conversation unavailable')}
    onRetry={retry} />
  return <NessieConversationRow {...conversationRow(item, palette)}
    onPress={() => navigate(roomThreadPath(place.channelId, place.threadId))} />
}

function BasicResult({ surface, palette }: { surface: BasicChatSurface; palette: CardTheme }) {
  const { components, dataModel } = surface.createSurface
  const nodes = new Map(components.map(node => [node.id, node]))
  function draw(id: string): ReactNode {
    // readIntegrationUiCards already validated the complete graph, including bindings.
    const node = nodes.get(id)
    if (!node) return null
    switch (node.component) {
      case 'Column': return <View style={cardStyles.column} key={id}>{node.children.map(draw)}</View>
      case 'Row': return <View style={cardStyles.row} key={id}>{node.children.map(draw)}</View>
      case 'Card': return <CardPanel key={id} palette={palette}>{draw(node.child)}</CardPanel>
      case 'Divider': return <View key={id} accessibilityRole="none" importantForAccessibility="no"
        style={[node.axis === 'vertical' ? styles.verticalDivider : styles.horizontalDivider,
          { backgroundColor: palette.divider }]} />
      case 'Text': return <CardText key={id} palette={palette} tone={node.variant}>
        {typeof node.text === 'string' ? node.text : dataModel?.[node.text['@path'].slice(1)]}
      </CardText>
    }
  }
  return <>{draw('root')}</>
}

const statusLabel = {
  idle: 'Idle', queued: 'Queued', running: 'Running', needs_setup: 'Needs setup',
  completed: 'Completed', failed: 'Failed', warning: 'Warning',
} satisfies Record<IntegrationUiCard['status'], string>
const statusColor: Partial<Record<IntegrationUiCard['status'], CardSemanticColor>> = {
  queued: 'link', running: 'link', needs_setup: 'warning', failed: 'danger', warning: 'warning',
}

function integrationLabel(productSlug: string | undefined, palette: CardTheme) {
  switch (productSlug) {
    case 'deep-water': return 'Deep Water'
    case 'deeptest': return 'DeepTest'
    case 'buildme': return 'buildme.live'
    case 'deepsignal': return 'DeepSignal'
    default: return chatText(palette, 'Integration')
  }
}

function LegacyResult({ item, palette, navigate, openInWeb }: { item: IntegrationUiCard; palette: CardTheme;
  navigate: (path: string) => void; openInWeb?: () => void }) {
  const [linkFailed, setLinkFailed] = useState(false)
  return <CardPanel palette={palette}>
    <View style={cardStyles.row}>
      <CardText palette={palette} tone="caption">{integrationLabel(item.productSlug, palette)}</CardText>
      <CardText palette={palette} tone="caption" semantic={statusColor[item.status]}>
        {chatText(palette, statusLabel[item.status])}
      </CardText>
    </View>
    <CardText palette={palette} tone="title">{item.title}</CardText>
    {item.summary ? <CardText palette={palette}>{item.summary}</CardText> : null}
    {item.fields?.map((field, index) => <View key={index} style={cardStyles.row}>
      <CardText palette={palette} tone="caption">{field.label}</CardText>
      <CardText palette={palette}>{field.value}</CardText>
    </View>)}
    {item.actions?.length ? <View style={cardStyles.row}>
      {item.actions.map(({ label, href, variant }, index) => href
        ? <CardButton key={index} label={label} palette={palette} primary={variant === 'primary'}
          role={href.startsWith('/') ? 'button' : 'link'} onPress={() => {
            setLinkFailed(false)
            if (href.startsWith('/')) navigate(href)
            else openCardLink(href, () => setLinkFailed(true))
          }} />
        : <CardText key={index} palette={palette} tone="caption">{label}</CardText>)}
    </View> : null}
    {linkFailed ? <WebCardButton palette={palette} open={openInWeb} /> : null}
  </CardPanel>
}

function IntegrationResults({ results, palette, externalAgent, navigate, openInWeb }: {
  results: IntegrationChatResult[]; palette: CardTheme; externalAgent: boolean;
  navigate: (path: string) => void; openInWeb?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const activities: ReactNode[] = []
  const cards: ReactNode[] = []
  results.forEach((result, index) => {
    if ('createSurface' in result) {
      cards.push(<BasicResult key={'basic:' + result.createSurface.surfaceId} surface={result} palette={palette} />)
      return
    }
    const destination = externalAgent && result.role === 'activity' ? activities : cards
    destination.push(<LegacyResult key={index} item={result} palette={palette}
      navigate={navigate} openInWeb={openInWeb} />)
  })
  return <>
    {activities.length ? <View style={cardStyles.column}>
      <CardButton palette={palette} label={chatText(palette, 'Thought process')} expanded={expanded}
        onPress={() => setExpanded(value => !value)} />
      {expanded ? activities : null}
    </View> : null}
    {cards}
  </>
}

const styles = StyleSheet.create({
  horizontalDivider: { height: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
  verticalDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', minHeight: 12 },
})
