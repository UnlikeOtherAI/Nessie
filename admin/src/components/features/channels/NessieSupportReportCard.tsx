import { useQueryClient } from '@tanstack/react-query'
import type { AgentCardPresenter, NessieSupportCardPresenter } from '@nessie/schemas'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useRespondToAgentCard } from '../../../facades/agent-cards/hooks'
import { channelKeys } from '../../../facades/channels/keys'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { FormError } from '../../shared/FormActions'
import { AgentCardBlocks } from './AgentCardBlocks'
import type { CardButton } from './agent-card-surface'

/*
 * An agent's offer to report a Nessie problem to Nessie Support
 * (docs/standards/nessie-support.md). The person it was offered to sees the
 * question, then the agent's draft to edit and send, then where the answer
 * will come; everyone else in the conversation sees one quiet line and never
 * the report. Built on the shared card surface; only the steps are its own.
 */

const REPORT_FIELD = 'report'

const firstLine = (text: string): string => text.split('\n').find((line) => line.trim())?.trim() ?? ''

const button = (key: string, label: string, style: CardButton['style'], disabled = false): CardButton =>
  ({ key, label, command: 'respond', style, disabled })

export function NessieSupportReportCard({ card, support }: {
  card: AgentCardPresenter
  support: NessieSupportCardPresenter
}) {
  const { t } = useTranslation('channels')
  const openRoute = useOpenRoute()
  const cache = useQueryClient()
  const respond = useRespondToAgentCard()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState(support.draft ?? '')
  const [error, setError] = useState<string | null>(null)
  const agent = card.agentName ?? t('child.agentCard.nessieSupport.agentFallback')
  const reporter = support.reporterName ?? t('child.agentCard.nessieSupport.reporterFallback')

  if (!support.reporter) {
    if (support.outcome === 'declined') return null
    return <p className="mt-2 text-sm text-[color:var(--tx3)]" data-testid="nessie-support-card-line">
      {support.outcome === 'open'
        ? t('child.agentCard.nessieSupport.mateAsked', { agent, reporter })
        : t('child.agentCard.nessieSupport.mateReported', { reporter })}
    </p>
  }
  if (support.outcome === 'declined') {
    return <p className="mt-2 text-sm text-[color:var(--tx3)]" data-testid="nessie-support-card-line">
      {t('child.agentCard.nessieSupport.declined', { agent })}
    </p>
  }

  const press = (actionKey: 'send' | 'decline') => {
    setError(null)
    respond.mutate(
      { actionKey, cardId: card.cardId, threadId: card.threadId,
        ...(actionKey === 'send' ? { values: { [REPORT_FIELD]: text.trim() } } : {}) },
      {
        onError: (failure) => setError(formErrorMessage(failure, t('child.agentCard.actionError'))),
        // The direct message is new on the first report: the sidebar learns of it here.
        onSuccess: () => { if (actionKey === 'send') void cache.invalidateQueries({ queryKey: channelKeys.all }) },
      },
    )
  }
  const open = card.status === 'open'
  const replied = support.outcome === 'replied'
  const busy = respond.isPending
  const reportBlock = card.blocks.find((block) => block.type === 'input' && block.key === REPORT_FIELD)
  const blocks = open && writing && reportBlock
    ? [{ ...reportBlock, label: t('child.agentCard.nessieSupport.draftLabel', { agent }) }]
    : []
  const buttons = open
    ? writing
      ? [button('send', t('child.agentCard.nessieSupport.send'), 'primary', busy || !text.trim()),
        button('decline', t('child.agentCard.nessieSupport.dontSend'), 'secondary', busy)]
      : [button('yes', t('child.agentCard.nessieSupport.yes'), 'primary', busy),
        button('decline', t('child.agentCard.nessieSupport.notNow'), 'secondary', busy)]
    : support.supportChannelId
      ? [button('open', t(replied ? 'child.agentCard.nessieSupport.readReply' : 'child.agentCard.nessieSupport.open'),
        'secondary')]
      : []
  const sentLine = support.sentText ? firstLine(support.sentText) : undefined

  return <AgentCardBlocks
    host={{
      cardId: card.cardId, bodyRef,
      frame: {
        title: t(open
          ? writing ? 'child.agentCard.nessieSupport.writeTitle' : 'child.agentCard.nessieSupport.question'
          : 'child.agentCard.nessieSupport.sentTitle'),
        subtitle: open
          ? writing ? t('child.agentCard.nessieSupport.sentWith', { agent }) : null
          : replied ? null : t('child.agentCard.nessieSupport.replyPromise'),
        status: open ? undefined : {
          label: t(replied ? 'child.agentCard.nessieSupport.repliedPill' : 'child.agentCard.nessieSupport.sentPill'),
          tone: replied ? 'accent' : 'success',
        },
        brand: false, signIn: false, review: false, error: !!error, buttons,
        receipt: sentLine, announceReceipt: false, portrait: false,
      },
      brand: null, signIn: null, review: null,
      error: <FormError className="agent-card-error">{error}</FormError>,
      onOpenComputer: () => undefined,
      onPress: (key) => {
        if (key === 'yes') setWriting(true)
        else if (key === 'send' || key === 'decline') press(key)
        else if (key === 'open' && support.supportChannelId) void openRoute(`/channels/${support.supportChannelId}`)
      },
    }}
    agentName={agent}
    blocks={blocks}
    disabled={busy}
    onChoiceChange={() => undefined}
    onQuickAnswer={() => undefined}
    onSecretChange={() => undefined}
    onValueChange={(key, value) => {
      if (key !== REPORT_FIELD || typeof value !== 'string') return
      setError(null)
      setText(value)
    }}
    ownAnswers={{}}
    providedSecretKeys={[]}
    quickChoiceKey={null}
    secrets={{}}
    settled={!open}
    values={{ [REPORT_FIELD]: text }}
  />
}
