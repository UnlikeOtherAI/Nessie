import type { ComponentProps } from 'react'
import { Icon } from '../../primitives/icons'
import { Row } from '../RowList'
import { RelativeTime, RowPreview, RowTitle, RowUnreadBadge } from './RowParts'
import { UnreadAccessories, UnreadMessageBindings, type UnreadMessageModel } from '../../../lib/interface/catalogue.generated'
import { ScreenSlots } from './ScreenSlots'

const MessageIcon = () => (
  <span
    aria-hidden="true"
    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-soft)] text-[color:var(--accent)]"
  >
    <Icon name="message" size="lg" />
  </span>
)

export function UnreadMessageRow({ model, locale, openConversation, gestures }: {
  gestures?: ComponentProps<typeof Row>['gestures']
  model: UnreadMessageModel
  locale: string
  openConversation: () => void
}) {
  return <Row gestures={gestures} leading={<MessageIcon />}
    title={<RowTitle value={model[UnreadMessageBindings.rowTitle]} />}
    subtitle={<RowPreview value={model[UnreadMessageBindings.rowPreview]} />}
    onClick={openConversation} trailing={
      <span className="flex flex-col items-end gap-1">
        <ScreenSlots layout={UnreadAccessories}>{{
          RelativeTime: <RelativeTime timestamp={model[UnreadMessageBindings.relativeTime]} locale={locale} />,
          UnreadBadge: <RowUnreadBadge count={model[UnreadMessageBindings.unreadBadge]} />,
        }}</ScreenSlots>
      </span>
    } />
}
