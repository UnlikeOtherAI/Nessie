import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { IntegrationUiCardSchema, type IntegrationUiCard } from '@nessie/schemas'

import { useTranslation } from 'react-i18next'
import { researchBriefPrefillState, researchConversationHref } from '../../../facades/deep-water/navigation'
import { Pill, type PillTone } from '../../primitives/Pill'
import { useResearchBriefDoorway } from '../deep-water/ResearchBriefHost'
import { AgentActivityTimeline } from './AgentActivityTimeline'
import { useFeedConversation } from './feed-conversation'

type IntegrationUiCardAction = NonNullable<IntegrationUiCard['actions']>[number]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const readIntegrationCards = (
  metadata: Record<string, unknown> | undefined,
): IntegrationUiCard[] => {
  const rawCards = metadata?.uiCards
  if (!Array.isArray(rawCards)) {
    return []
  }

  return rawCards.flatMap((rawCard) => {
    if (!isRecord(rawCard)) {
      return []
    }
    const parsed = IntegrationUiCardSchema.safeParse(rawCard)
    return parsed.success ? [parsed.data] : []
  })
}

const productLabel = (slug: string | undefined, integrationLabel: string): string => {
  if (slug === 'deep-water') return 'Deep Water'
  if (slug === 'deeptest') return 'DeepTest'
  if (slug === 'buildme') return 'buildme.live'
  if (slug === 'deepsignal') return 'DeepSignal'
  return integrationLabel
}

const statusKey = (status: IntegrationUiCard['status']): string => `child.integrationStatus.${status}`

const statusTone = (status: IntegrationUiCard['status']): PillTone =>
  status === 'completed'
    ? 'success'
    : status === 'failed'
      ? 'danger'
      : status === 'warning' || status === 'needs_setup'
        ? 'warning'
        : status === 'running' || status === 'queued'
          ? 'accent'
          : 'muted'

const actionClass = (variant: IntegrationUiCardAction['variant']): string =>
  [
    'inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-semibold',
    variant === 'primary'
      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
      : 'border border-[var(--sep)] bg-[var(--overlay-weak)] text-[var(--tx2)]',
  ].join(' ')

const LaunchIcon = () => (
  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
    <path d="M7 17 17 7M9 7h8v8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** Where a card's message sits: its thread, and the reply thread's root when it is a reply. */
export type MessagePlace = { rootMessageId: string | null; threadId: string }

/**
 * An older DeepWater card's "open the launcher" action. The launcher is gone:
 * every research is agreed as a brief first, so the action opens a new brief
 * pre-filled with the card's question and nothing else, coming back where the
 * card is — its conversation (from the feed it sits in, which may be a drawer
 * or a Threads inbox card over another screen), its thread and its reply
 * thread. The card's other presets (depth, sections, output) were launcher
 * settings a brief negotiates with DeepWater's planner instead.
 */
const DeepWaterResearchBriefAction = ({
  action,
  place,
}: {
  action: IntegrationUiCardAction
  place: MessagePlace
}) => {
  const conversation = useFeedConversation()
  const doorway = useResearchBriefDoorway()
  const navigate = useOpenRoute()

  const open = () => {
    const topic = action.preset?.query ?? ''
    const origin = conversation
      ? {
        channelId: conversation.channelId,
        kind: 'thread' as const,
        threadId: place.threadId,
        ...(place.rootMessageId ? { rootMessageId: place.rootMessageId } : {}),
      }
      : null
    if (doorway.openNew) {
      // With no conversation named (a surface still opening), the screen's own
      // conversation is the place, narrowed to this card's reply thread.
      doorway.openNew(topic, origin ? { origin } : { rootMessageId: place.rootMessageId })
      return
    }
    if (!origin) {
      console.error('[deep-water] an older research card has no conversation to open a brief on')
      return
    }
    // No brief host here: the card's conversation opens the brief itself.
    void navigate(researchConversationHref(origin), { state: researchBriefPrefillState(topic, place.rootMessageId) })
  }

  return (
    <button
      className={`${actionClass(action.variant)} gap-1.5`}
      data-testid="deep-water-research-brief-card-action"
      onClick={open}
      type="button"
    >
      {action.label}
    </button>
  )
}

const MessageUiCard = ({ card, place }: { card: IntegrationUiCard; place: MessagePlace }) => {
  const { t } = useTranslation('channels')
  return (
  <div className="rounded-lg border border-[var(--sep)] bg-[var(--panel)] p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase text-[var(--tx3)]">
        {productLabel(card.productSlug, t('child.integrationStatus.integration'))}
      </span>
      <Pill className="font-semibold" radius="chip" size="sm" tone={statusTone(card.status)} uppercase={false}>
        {t(statusKey(card.status))}
      </Pill>
    </div>
    <div className="mt-2 text-sm font-semibold text-[var(--tx)]">{card.title}</div>
    {card.summary ? (
      <p className="mt-1 text-sm leading-6 text-[var(--tx2)]">{card.summary}</p>
    ) : null}
    {card.fields?.length ? (
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {card.fields.map((field) => (
          <div className="min-w-0 rounded border border-[var(--sep)] px-2 py-1.5" key={field.label}>
            <dt className="truncate text-[11px] font-semibold uppercase text-[var(--tx3)]">
              {field.label}
            </dt>
            <dd className="truncate text-xs text-[var(--tx)]">{field.value}</dd>
          </div>
        ))}
      </dl>
    ) : null}
    {card.actions?.length ? (
      <div className="mt-3 flex flex-wrap gap-2">
        {card.actions.map((action) =>
          action.type === 'open_deep_water_research_launcher' ? (
            <DeepWaterResearchBriefAction action={action} key={action.label} place={place} />
          ) : action.href ? (
            <a
              className={`${actionClass(action.variant)} gap-1.5`}
              href={action.href}
              key={`${action.label}:${action.href}`}
              rel="noreferrer"
              target={action.href.startsWith('http') ? '_blank' : undefined}
            >
              {action.label}
              {action.href.startsWith('http') ? <LaunchIcon /> : null}
            </a>
          ) : (
            <span
              className={`${actionClass(action.variant)} cursor-default gap-1.5 opacity-60`}
              key={action.label}
            >
              {action.label}
            </span>
          ),
        )}
      </div>
    ) : null}
  </div>
  )
}

export const MessageUiCards = ({
  metadata,
  place,
  // External-agent assistant turns render their `role: 'activity'` cards as a
  // collapsed plan/timeline (the reasoning view); result cards stay flat. For
  // every other surface all cards render flat, exactly as before.
  isExternalAgent = false,
}: {
  metadata: Record<string, unknown> | undefined
  /** Where the message carrying these cards sits. */
  place: MessagePlace
  isExternalAgent?: boolean
}) => {
  const cards = readIntegrationCards(metadata)
  if (cards.length === 0) {
    return null
  }

  const activities = isExternalAgent
    ? cards.filter((card) => card.role === 'activity')
    : []
  const flatCards = isExternalAgent
    ? cards.filter((card) => card.role !== 'activity')
    : cards

  return (
    <>
      {activities.length > 0 ? <AgentActivityTimeline activities={activities} /> : null}
      {flatCards.length > 0 ? (
        <div className="mt-2 grid max-w-2xl gap-2">
          {flatCards.map((card, index) => (
            <MessageUiCard card={card} key={`${card.kind}:${card.title}:${index}`} place={place} />
          ))}
        </div>
      ) : null}
    </>
  )
}
