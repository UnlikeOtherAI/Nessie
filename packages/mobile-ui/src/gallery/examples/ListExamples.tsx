import { useState } from 'react'
import { View } from 'react-native'
import { NessieFAB } from '../../actions/NessieButton'
import { NessieSegmentedControl } from '../../inputs/NessieSelect'
import { NessieSearchField } from '../../inputs/NessieTextField'
import { NessieDataRow, NessieListRow } from '../../lists/NessieListRow'
import { NessieList, NessieSection } from '../../lists/NessieSection'
import { NessieSwipeRow } from '../../lists/NessieSwipeRow'
import { NessieAvatar, NessieChip, NessieChipStrip } from '../../marks/NessiePill'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessiePageHeader, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { NessieEmptyState, NessieLoadMore, NessieLoadState, NessiePager } from '../../states/NessieStates'
import type { NessieLoadPhase, NessiePagingState, NessieToast } from '../../states/NessieStates'
import { space } from '../../theme/tokens.generated'
import { noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { invoices, tickets, wait } from './data'
import type { ExampleTicket } from './data'

/**
 * A list that loads in pages. Copy this for any list of things a person opens.
 *
 * Structure: `NessieScreen` with `scrolls={false}` holds a `NessieList`; search and filters are its
 * `header`; `NessieLoadMore` is its `footer`; `NessieLoadState` stands in for the list while the
 * first page loads or fails; `empty` says what “nothing here” looks like. Pull to refresh reloads
 * the first page. The floating button is the one way to add.
 */
export function ListExample(props: ExampleProps) {
  const [phase, setPhase] = useState<NessieLoadPhase<ExampleTicket[]>>({ status: 'loaded', value: tickets(0) })
  const [paging, setPaging] = useState<NessiePagingState>({ status: 'more' })
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('open')
  const [toast, setToast] = useState<NessieToast | null>(null)

  const loadMore = async () => {
    if (phase.status !== 'loaded') return
    setPaging({ status: 'loading' })
    await wait(600)
    const next = page + 1
    setPage(next)
    setPhase({ status: 'loaded', value: [...phase.value, ...tickets(next)] })
    setPaging({ status: next >= 2 ? 'finished' : 'more' })
  }

  const reload = async () => {
    await wait(600)
    setPage(0)
    setPhase({ status: 'loaded', value: tickets(0) })
    setPaging({ status: 'more' })
  }

  const matches = (all: ExampleTicket[]) => {
    const needle = query.trim().toLocaleLowerCase()
    return all.filter(
      (ticket) =>
        (filter !== 'waiting' || ticket.status === 'Waiting') &&
        (needle === '' || ticket.title.toLocaleLowerCase().includes(needle)),
    )
  }

  const row = (ticket: ExampleTicket) => (
    <NessieSwipeRow
      leading={[{ title: 'Read', icon: 'markRead', onPress: noop }]}
      trailing={[
        {
          title: 'Archive',
          icon: 'archive',
          tone: 'neutral',
          onPress: () => setToast({ message: 'Ticket archived', actionTitle: 'Undo' }),
        },
      ]}
    >
      <NessieListRow
        title={ticket.title}
        subtitle={ticket.owner}
        meta={ticket.time}
        leading={{ kind: 'avatar', avatar: <NessieAvatar name={ticket.owner} /> }}
        accessory={ticket.status === 'Waiting' ? { kind: 'pill', text: ticket.status, tone: ticket.tone } : undefined}
        isEmphasized={ticket.unread}
        onPress={noop}
      />
    </NessieSwipeRow>
  )

  return (
    <NessieScreen
      width="full"
      scrolls={false}
      topBar={
        <NessieTopBar
          title="Tickets"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'filter', label: 'Filter', onPress: noop }]}
        />
      }
      floating={<NessieFAB icon="plus" label="New ticket" onPress={noop} />}
      toast={toast}
      onDismissToast={() => setToast(null)}
    >
      <NessieLoadState phase={phase} onRetry={() => void reload()}>
        {(all) => {
          const shown = matches(all)
          return (
            <NessieList
              data={shown}
              keyExtractor={(ticket) => String(ticket.id)}
              renderItem={row}
              onRefresh={reload}
              header={
                <View style={{ paddingVertical: space.s8, gap: space.s8 }}>
                  <NessiePageMargin>
                    <NessieSearchField value={query} onChangeText={setQuery} placeholder="Search tickets" />
                  </NessiePageMargin>
                  <NessieChipStrip>
                    <NessieChip
                      title="Open"
                      isSelected={filter === 'open'}
                      count={all.length}
                      onPress={() => setFilter('open')}
                    />
                    <NessieChip
                      title="Waiting"
                      isSelected={filter === 'waiting'}
                      onPress={() => setFilter('waiting')}
                    />
                  </NessieChipStrip>
                </View>
              }
              footer={shown.length > 0 ? <NessieLoadMore state={paging} onPress={() => void loadMore()} /> : undefined}
              empty={<NessieEmptyState title="Nothing matches" message="Try another word or filter." icon="search" />}
            />
          )
        }}
      </NessieLoadState>
    </NessieScreen>
  )
}

const pageCount = 7

/**
 * Records read one page at a time. Copy this where a web page shows a table.
 *
 * Structure: a `NessieScreen` that scrolls; a `NessiePageHeader`; one plain `NessieSection` of
 * `NessieDataRow`s, each a table row turned on its side; a `NessiePager` under it. Changing page
 * replaces the rows and keeps the header where it is.
 */
export function TableExample(props: ExampleProps) {
  const [page, setPage] = useState(2)
  const [status, setStatus] = useState('all')
  return (
    <NessieScreen
      width="full"
      topBar={
        <NessieTopBar
          title="Finance"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'download', label: 'Export', onPress: noop }]}
        />
      }
    >
      <NessiePageHeader title="Invoices" subtitle="54 sent this year" />
      <NessiePageMargin>
        <NessieSegmentedControl
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', title: 'All' },
            { value: 'unpaid', title: 'Unpaid' },
            { value: 'paid', title: 'Paid' },
          ]}
        />
      </NessiePageMargin>
      <NessieSection style="plain">
        {invoices(page).map((invoice) => (
          <NessieDataRow
            key={invoice.id}
            title={invoice.customer}
            subtitle={invoice.reference}
            amount={invoice.amount}
            status={invoice.status}
            statusTone={invoice.tone}
            onPress={noop}
          />
        ))}
      </NessieSection>
      <NessiePageMargin>
        <NessiePager
          page={page}
          pageCount={pageCount}
          hasNext={page < pageCount}
          onPrevious={() => setPage(page - 1)}
          onNext={() => setPage(page + 1)}
        />
      </NessiePageMargin>
    </NessieScreen>
  )
}
