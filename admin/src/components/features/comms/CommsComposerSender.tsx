import { useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsConversationDetail, CommsEndpoint } from '@nessie/schemas'

import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { customerName, isMetaProvider } from '../../../facades/comms/provider-names'

type Stream = CommsConversationDetail['conversation']['streams'][number]

/**
 * Who a reply goes out as and to (docs/plans/2026-09-28-comms/inbox.md §5):
 * "From Help email → casey@acme.example". With more than one stream to answer
 * on it becomes the picker over them; the choice stays deliberate and is
 * pinned while a sent reply's delivery is still being settled.
 */
export const CommsComposerSender = ({ displayStream, endpoints, locked, onChoose, selectedStream, streams, topic }: {
  displayStream: Stream | undefined
  endpoints: CommsEndpoint[]
  locked: boolean
  onChoose: (streamId: string) => void
  selectedStream: Stream | undefined
  streams: Stream[]
  topic: string
}) => {
  const { t } = useTranslation('comms')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  if (!displayStream) return null
  const account = (stream: Stream) => endpoints.find((endpoint) => endpoint.id === stream.endpointId)?.label
    ?? t('queue.accountUnavailable')
  // A Facebook or Instagram customer's address is a Page-scoped id, and a
  // Nessie customer's reply goes to their Nessie messages: say their name.
  const recipient = (stream: Stream) => isMetaProvider(stream.provider) || stream.provider === 'nessie'
    ? customerName(t, stream.provider, stream.customerDisplayName)
    : stream.customerAddress
  const line = t('composer.fromTo', { from: account(displayStream), to: recipient(displayStream) })
  if (streams.length < 2) {
    return <span className="comms-sender-line" title={line}>{line}</span>
  }
  return (
    <>
      <button
        aria-expanded={menu.anchor !== null}
        aria-haspopup="menu"
        aria-label={t('composer.chooseStream', { current: line })}
        className="comms-compact-button comms-sender-line min-w-0"
        disabled={locked}
        onClick={(event) => menu.openFor(event.currentTarget)}
        ref={button}
        title={line}
        type="button"
      >
        <span className="truncate">{line}</span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      </button>
      <ContextMenu
        anchor={menu.anchor}
        items={streams.map((stream) => ({
          kind: 'radio', id: stream.id, checked: stream.id === selectedStream?.id,
          label: `${t('composer.fromTo', { from: account(stream), to: recipient(stream) })} · ${stream.subject ?? topic}`,
          onSelect: () => onChoose(stream.id),
        }))}
        label={t('reader.replyAccount')}
        onClose={menu.close}
        returnFocusRef={button}
      />
    </>
  )
}
