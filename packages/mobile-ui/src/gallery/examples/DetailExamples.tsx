import { useState } from 'react'
import { View } from 'react-native'
import { NessieHTMLPreview } from '../../containers/NessieHTMLPreview'
import { NessieButton, NessieButtonRow, NessieLink } from '../../actions/NessieButton'
import {
  NessieCard,
  NessieCardHeader,
  NessieNotice,
  NessieProgressBar,
  NessieStatGrid,
  NessieStatTile,
  NessieTimelineItem,
} from '../../containers/NessieCard'
import { NessieCalendarGrid } from '../../lists/NessieCalendarGrid'
import { NessieListRow, NessieValueRow } from '../../lists/NessieListRow'
import { NessieSection, NessieSectionHeader } from '../../lists/NessieSection'
import { NessieTrendChart } from '../../lists/NessieTrendChart'
import { NessiePill } from '../../marks/NessiePill'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageHeader, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { nessieConfirm } from '../../screens/NessieSheet'
import type { NessieToast } from '../../states/NessieStates'
import { NessieText } from '../../theme/primitives'
import { space } from '../../theme/tokens.generated'
import { noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { calendarLanes, calendarTicks, trendPoints, trendSeries } from './calendarAndTrendData'
import { wait } from './data'

/**
 * One thing and what you can do with it. Copy this for a ticket, an invoice, a client, a computer.
 *
 * Structure: a grouped `NessieScreen`; a `NessiePageHeader` naming the thing with its status pill
 * under it; a notice only when something needs the reader; facts in grouped `NessieSection`s of
 * `NessieValueRow`s; history as `NessieTimelineItem`s; the actions that finish the screen in a
 * `NessieBottomBar`, everything else in the top bar’s More menu.
 */
export function DetailExample(props: ExampleProps) {
  const [toast, setToast] = useState<NessieToast | null>(null)
  const confirmVoid = () =>
    nessieConfirm({
      title: 'Void this invoice?',
      message: 'The customer is told it no longer needs paying.',
      confirmTitle: 'Void invoice',
      cancelTitle: 'Keep invoice',
      onConfirm: () => setToast({ message: 'Invoice voided' }),
    })
  return (
    <NessieScreen
      surface="grouped"
      topBar={
        <NessieTopBar
          title="Invoice"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'share', label: 'Share', onPress: noop }]}
          overflow={[
            [{ title: 'Duplicate', icon: 'copy', onPress: noop }],
            [{ title: 'Void invoice', icon: 'trash', destructive: true, onPress: confirmVoid }],
          ]}
        />
      }
      bottomBar={
        <NessieBottomBar>
          <NessieButtonRow>
            <NessieButton title="Record payment" variant="primary" fullWidth onPress={noop} />
            <NessieButton title="Message" icon="message" fullWidth onPress={noop} />
          </NessieButtonRow>
        </NessieBottomBar>
      }
      toast={toast}
      onDismissToast={() => setToast(null)}
    >
      <NessiePageHeader title="Brightwater Ltd" subtitle="INV-20418 · £4,120.00" eyebrow="Invoice" />
      <NessiePageMargin>
        <View style={{ flexDirection: 'row', gap: space.s8 }}>
          <NessiePill text="Overdue" tone="danger" icon="warning" />
          <NessiePill text="Sent 2 Dec" />
        </View>
      </NessiePageMargin>
      <NessiePageMargin>
        <NessieNotice message="Payment is 6 days late. A reminder has not been sent yet." tone="warning">
          <NessieButton
            title="Send reminder"
            variant="tinted"
            size="compact"
            onPress={() => setToast({ message: 'Reminder sent' })}
          />
        </NessieNotice>
      </NessiePageMargin>
      <NessieHTMLPreview
        html="<h2>Renewal reminder</h2><p>Your plan renews on <strong>Friday</strong>.</p>"
        height={160}
        renderDocument={() => (
          <View>
            <NessieText variant="title">Renewal reminder</NessieText>
            <NessieText>Your plan renews on Friday.</NessieText>
          </View>
        )}
      />
      <NessieSection title="Details">
        <NessieValueRow label="Customer" value="Brightwater Ltd" />
        <NessieValueRow label="Due" value="12 Dec 2026" tone="danger" />
        <NessieValueRow label="Reference" value="INV-20418" isMonospaced />
        <NessieListRow title="Owner" accessory={{ kind: 'value', text: 'Ana Novak' }} onPress={noop} />
      </NessieSection>
      <NessieSection title="Files">
        <NessieListRow
          title="INV-20418.pdf"
          subtitle="212 KB"
          leading={{ kind: 'icon', name: 'fileText' }}
          accessory={{ kind: 'chevron' }}
          onPress={noop}
        />
      </NessieSection>
      <NessieSectionHeader title="History" />
      <NessiePageMargin>
        <NessieTimelineItem title="Marked overdue" meta="12 Dec" tone="danger" />
        <NessieTimelineItem title="Viewed by the customer" meta="3 Dec" />
        <NessieTimelineItem title="Sent by Billing agent" meta="2 Dec" tone="success" isLast />
      </NessiePageMargin>
    </NessieScreen>
  )
}

/**
 * The front page of a section: what needs attention, in numbers and a short list.
 *
 * Structure: a grouped `NessieScreen`; a `NessieStatGrid` of the numbers someone acts on, each
 * tile a count with its consequence; a `NessieCard` for the one thing in progress; a short
 * `NessieSection` of the most urgent rows with a header link to the full list. A dashboard links
 * out; it does not grow its own detail.
 */
export function DashboardExample(props: ExampleProps) {
  return (
    <NessieScreen
      surface="grouped"
      onRefresh={() => wait(500)}
      topBar={
        <NessieTopBar
          title="Home"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'notifications', label: 'Alerts', badge: 3, onPress: noop }]}
        />
      }
    >
      <NessiePageHeader title="Good morning, Ana" subtitle="Three things need you today." />
      <NessiePageMargin>
        <NessieStatGrid>
          <NessieStatTile label="Awaiting approval" value="3" caption="Oldest 2 days" tone="warning" />
          <NessieStatTile label="Overdue invoices" value="5" caption="£11,240 outstanding" tone="danger" />
          <NessieStatTile label="Open tickets" value="42" caption="6 due today" />
          <NessieStatTile label="Cash" value="£18.4k" caption="+£2.1k this week" tone="success" />
        </NessieStatGrid>
      </NessiePageMargin>
      <NessiePageMargin>
        <NessieCard>
          <NessieCardHeader title="Importing contacts" eyebrow="Running" status="35%" tone="info" />
          <NessieProgressBar value={0.35} label="350 of 1,000 contacts" />
          <NessieLink title="See what was skipped" onPress={noop} />
        </NessieCard>
      </NessiePageMargin>
      <NessieSectionHeader title="Needs you" count={3} trailing={<NessieLink title="Show all" onPress={noop} />} />
      <NessiePageMargin>
        <NessieCard>
          <NessieCardHeader title="Today’s schedule" />
          <NessieCalendarGrid ticks={calendarTicks} lanes={calendarLanes(noop)} />
          <NessieCardHeader title="Tickets this week" />
          <NessieTrendChart label="Closed tickets" series={trendSeries} points={trendPoints} />
          {trendPoints.map((point) => (
            <NessieListRow key={point.label} title={point.label} meta={String(point.values[0])} />
          ))}
        </NessieCard>
      </NessiePageMargin>
      <NessieSection>
        <NessieListRow
          title="Send the renewal reminder?"
          subtitle="Billing agent · 14 customers"
          leading={{ kind: 'icon', name: 'mail', tone: 'warning' }}
          accessory={{ kind: 'chevron' }}
          onPress={noop}
        />
        <NessieListRow
          title="Refund for order 7731"
          subtitle="Support agent · £86.00"
          leading={{ kind: 'icon', name: 'credits', tone: 'warning' }}
          accessory={{ kind: 'chevron' }}
          onPress={noop}
        />
        <NessieListRow
          title="Mailbox stopped syncing"
          subtitle="Since Tuesday"
          leading={{ kind: 'icon', name: 'mailboxes', tone: 'danger' }}
          accessory={{ kind: 'chevron' }}
          onPress={noop}
        />
      </NessieSection>
    </NessieScreen>
  )
}
