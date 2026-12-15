import {
  BookingDemo,
  BroadcastDemo,
  SocialDemo,
  StockDemo,
  WatchDemo,
  type BookingCopy,
  type BroadcastCopy,
  type SocialCopy,
  type StockCopy,
  type WatchCopy,
} from './operations'
import { BrowserDemo, type BrowserCopy } from './browser'
import {
  ApprovalDemo,
  ChannelDemo,
  CostDemo,
  HandoffDemo,
  MailDemo,
  RepeatDemo,
  type ApprovalCopy,
  type ChannelCopy,
  type CostCopy,
  type HandoffCopy,
  type MailCopy,
  type RepeatCopy,
} from './teammates'

// One small animated replay, chosen and worded by the page that shows it. The
// homepage's "Not bots. Real teammates." cards and every industry page's
// "What it does next" cards are the same twelve mechanisms with different
// words — never a second implementation of a replay.

export type DemoSpec =
  | MailCopy
  | HandoffCopy
  | ChannelCopy
  | RepeatCopy
  | ApprovalCopy
  | CostCopy
  | WatchCopy
  | StockCopy
  | BroadcastCopy
  | BookingCopy
  | SocialCopy
  | BrowserCopy

export function Demo({ spec, index }: { spec: DemoSpec; index: number }) {
  const delay = index * 450
  switch (spec.kind) {
    case 'mail': return <MailDemo copy={spec} delay={delay} />
    case 'handoff': return <HandoffDemo copy={spec} delay={delay} />
    case 'channel': return <ChannelDemo copy={spec} delay={delay} />
    case 'repeat': return <RepeatDemo copy={spec} delay={delay} />
    case 'approval': return <ApprovalDemo copy={spec} delay={delay} />
    case 'cost': return <CostDemo copy={spec} delay={delay} />
    case 'watch': return <WatchDemo copy={spec} delay={delay} />
    case 'stock': return <StockDemo copy={spec} delay={delay} />
    case 'broadcast': return <BroadcastDemo copy={spec} delay={delay} />
    case 'booking': return <BookingDemo copy={spec} delay={delay} />
    case 'social': return <SocialDemo copy={spec} delay={delay} />
    case 'browser': return <BrowserDemo copy={spec} delay={delay} />
  }
}
