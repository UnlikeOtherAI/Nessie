package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieChip
import works.nessie.ui.NessieChipStrip
import works.nessie.ui.NessieDataRow
import works.nessie.ui.NessieEmptyState
import works.nessie.ui.NessieFAB
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieList
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieLoadMore
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessieLoadState
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessiePager
import works.nessie.ui.NessiePagingState
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSearchField
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionStyle
import works.nessie.ui.NessieSegmentedControl
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieSwipeAction
import works.nessie.ui.NessieSwipeRow
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieTopBar

/** How long the examples pretend a request takes. */
internal const val REQUEST_MILLIS = 600L

private const val LAST_TICKET_PAGE = 2

/**
 * A list that loads in pages. Copy this for any list of things a person opens.
 *
 * Structure: `NessieScreen` with `scrolls = false` holds a `NessieList`; search and filters are its
 * `header`; `NessieLoadMore` is its `footer`; `NessieLoadState` stands in for the list while the
 * first page loads or fails; `empty` says what “nothing here” looks like. Pull to refresh reloads
 * the first page. The floating button is the one way to add.
 */
@Composable
internal fun ListExample(onBack: () -> Unit) {
    var phase by remember {
        mutableStateOf<NessieLoadPhase<List<ExampleTicket>>>(NessieLoadPhase.Loaded(tickets(0)))
    }
    var paging by remember { mutableStateOf<NessiePagingState>(NessiePagingState.More) }
    var page by remember { mutableIntStateOf(0) }
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("open") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val scope = rememberCoroutineScope()

    val loadMore: () -> Unit = {
        val loaded = (phase as? NessieLoadPhase.Loaded)?.value
        if (loaded != null) {
            scope.launch {
                paging = NessiePagingState.Loading
                delay(REQUEST_MILLIS)
                val next = page + 1
                page = next
                phase = NessieLoadPhase.Loaded(loaded + tickets(next))
                paging = if (next >= LAST_TICKET_PAGE) NessiePagingState.Finished else NessiePagingState.More
            }
        }
    }
    val reload: suspend () -> Unit = {
        delay(REQUEST_MILLIS)
        page = 0
        phase = NessieLoadPhase.Loaded(tickets(0))
        paging = NessiePagingState.More
    }

    NessieScreen(
        width = NessieScreenWidth.Full,
        scrolls = false,
        topBar = {
            NessieTopBar(
                "Tickets",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Filter, "Filter", onClick = noop)),
            )
        },
        floating = { NessieFAB(NessieIconName.Plus, "New ticket", noop) },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessieLoadState(phase, onRetry = { scope.launch { reload() } }) { all ->
            val needle = query.trim().lowercase()
            val shown = all.filter { ticket ->
                (filter != "waiting" || ticket.status == "Waiting") &&
                    (needle.isEmpty() || needle in ticket.title.lowercase())
            }
            val footer: (@Composable () -> Unit)? = if (shown.isNotEmpty()) {
                { NessieLoadMore(paging, loadMore) }
            } else {
                null
            }
            NessieList(
                shown,
                key = { ticket -> ticket.id },
                onRefresh = reload,
                header = {
                    Column(
                        Modifier.padding(vertical = NessieSpace.s8),
                        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    ) {
                        NessiePageMargin {
                            NessieSearchField(query, { query = it }, placeholder = "Search tickets")
                        }
                        NessieChipStrip {
                            NessieChip(
                                "Open",
                                isSelected = filter == "open",
                                count = all.size,
                                onClick = { filter = "open" },
                            )
                            NessieChip("Waiting", isSelected = filter == "waiting", onClick = { filter = "waiting" })
                        }
                    }
                },
                footer = footer,
                empty = {
                    NessieEmptyState(
                        "Nothing matches",
                        message = "Try another word or filter.",
                        icon = NessieIconName.Search,
                    )
                },
            ) { ticket ->
                NessieSwipeRow(
                    leading = listOf(NessieSwipeAction("Read", NessieIconName.MarkRead, onClick = noop)),
                    trailing = listOf(
                        NessieSwipeAction("Archive", NessieIconName.Archive, NessieTone.Neutral) {
                            toast = NessieToast("Ticket archived", actionTitle = "Undo")
                        },
                    ),
                ) {
                    NessieListRow(
                        ticket.title,
                        subtitle = ticket.owner,
                        meta = ticket.time,
                        leading = NessieRowLeading.Avatar(ticket.owner),
                        accessory = if (ticket.status == "Waiting") {
                            NessieRowAccessory.Pill(ticket.status, ticket.tone)
                        } else {
                            null
                        },
                        isEmphasized = ticket.unread,
                        onClick = noop,
                    )
                }
            }
        }
    }
}

private const val INVOICE_PAGES = 7

/**
 * Records read one page at a time. Copy this where a web page shows a table.
 *
 * Structure: a `NessieScreen` that scrolls; a `NessiePageHeader`; one plain `NessieSection` of
 * `NessieDataRow`s, each a table row turned on its side; a `NessiePager` under it. Changing page
 * replaces the rows and keeps the header where it is.
 */
@Composable
internal fun TableExample(onBack: () -> Unit) {
    var page by remember { mutableIntStateOf(2) }
    var status by remember { mutableStateOf("all") }
    NessieScreen(
        width = NessieScreenWidth.Full,
        topBar = {
            NessieTopBar(
                "Finance",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Download, "Export", onClick = noop)),
            )
        },
    ) {
        NessiePageHeader("Invoices", subtitle = "54 sent this year")
        NessiePageMargin {
            NessieSegmentedControl(
                "Status",
                status,
                { status = it },
                listOf(NessieOption("all", "All"), NessieOption("unpaid", "Unpaid"), NessieOption("paid", "Paid")),
            )
        }
        NessieSection(style = NessieSectionStyle.Plain) {
            for (invoice in invoices(page)) {
                key(invoice.id) {
                    NessieDataRow(
                        invoice.customer,
                        subtitle = invoice.reference,
                        amount = invoice.amount,
                        status = invoice.status,
                        statusTone = invoice.tone,
                        onClick = noop,
                    )
                }
            }
        }
        NessiePageMargin {
            NessiePager(
                page,
                hasNext = page < INVOICE_PAGES,
                onPrevious = { page -= 1 },
                onNext = { page += 1 },
                pageCount = INVOICE_PAGES,
            )
        }
    }
}
