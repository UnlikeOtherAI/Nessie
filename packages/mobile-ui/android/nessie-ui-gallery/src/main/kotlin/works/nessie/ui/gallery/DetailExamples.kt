package works.nessie.ui.gallery

import works.nessie.ui.NessieCalendarGrid
import works.nessie.ui.NessieTrendChart

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonRow
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieCard
import works.nessie.ui.NessieCardHeader
import works.nessie.ui.NessieConfirm
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieHTMLPreview
import works.nessie.ui.NessieNotice
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessiePill
import works.nessie.ui.NessieProgressBar
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionHeader
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieStatGrid
import works.nessie.ui.NessieStatTile
import works.nessie.ui.NessieTimelineItem
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieTopBar
import works.nessie.ui.NessieValueRow

/**
 * One thing and what you can do with it. Copy this for a ticket, an invoice, a client, a computer.
 *
 * Structure: a grouped `NessieScreen`; a `NessiePageHeader` naming the thing with its status pill
 * under it; a notice only when something needs the reader; facts in grouped `NessieSection`s of
 * `NessieValueRow`s; history as `NessieTimelineItem`s; the actions that finish the screen in a
 * `NessieBottomBar`, everything else in the top bar’s More menu. `NessieConfirm` asks before the
 * one act that cannot be taken back.
 */
@Composable
internal fun DetailExample(onBack: () -> Unit) {
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    var confirmingVoid by remember { mutableStateOf(false) }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                "Invoice",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Share, "Share", onClick = noop)),
                overflow = listOf(
                    listOf(NessieMenuItem("Duplicate", NessieIconName.Copy, onClick = noop)),
                    listOf(
                        NessieMenuItem("Void invoice", NessieIconName.Trash, destructive = true) {
                            confirmingVoid = true
                        },
                    ),
                ),
            )
        },
        bottomBar = {
            NessieBottomBar {
                NessieButtonRow {
                    NessieButton(
                        "Record payment",
                        noop,
                        Modifier.weight(1f),
                        variant = NessieButtonVariant.Primary,
                        fullWidth = true,
                    )
                    NessieButton(
                        "Message",
                        noop,
                        Modifier.weight(1f),
                        icon = NessieIconName.Message,
                        fullWidth = true,
                    )
                }
            }
        },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessiePageHeader("Brightwater Ltd", subtitle = "INV-20418 · £4,120.00", eyebrow = "Invoice")
        NessiePageMargin {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessiePill("Overdue", tone = NessieTone.Danger, icon = NessieIconName.Warning)
                NessiePill("Sent 2 Dec")
            }
        }
        NessiePageMargin {
            NessieNotice(
                "Payment is 6 days late. A reminder has not been sent yet.",
                tone = NessieTone.Warning,
            ) {
                NessieButton(
                    "Send reminder",
                    { toast = NessieToast("Reminder sent") },
                    variant = NessieButtonVariant.Tinted,
                    size = NessieButtonSize.Compact,
                )
            }
        }
        NessieHTMLPreview("<h2>Renewal reminder</h2><p>Your plan renews on <strong>Friday</strong>.</p>",
            height = 160.dp)
        NessieSection(title = "Details") {
            NessieValueRow("Customer", "Brightwater Ltd")
            NessieValueRow("Due", "12 Dec 2026", tone = NessieTone.Danger)
            NessieValueRow("Reference", "INV-20418", isMonospaced = true)
            NessieListRow("Owner", accessory = NessieRowAccessory.Value("Ana Novak"), onClick = noop)
        }
        NessieSection(title = "Files") {
            NessieListRow(
                "INV-20418.pdf",
                subtitle = "212 KB",
                leading = NessieRowLeading.Icon(NessieIconName.FileText),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
        }
        NessieSectionHeader("History")
        NessiePageMargin {
            NessieTimelineItem("Marked overdue", meta = "12 Dec", tone = NessieTone.Danger)
            NessieTimelineItem("Viewed by the customer", meta = "3 Dec")
            NessieTimelineItem("Sent by Billing agent", meta = "2 Dec", tone = NessieTone.Success, isLast = true)
        }
    }
    NessieConfirm(
        isPresented = confirmingVoid,
        title = "Void this invoice?",
        confirmTitle = "Void invoice",
        cancelTitle = "Keep invoice",
        onConfirm = { toast = NessieToast("Invoice voided") },
        onDismiss = { confirmingVoid = false },
        message = "The customer is told it no longer needs paying.",
    )
}

private const val REFRESH_MILLIS = 500L

/**
 * The front page of a section: what needs attention, in numbers and a short list.
 *
 * Structure: a grouped `NessieScreen`; a `NessieStatGrid` of the numbers someone acts on, each
 * tile a count with its consequence; a `NessieCard` for the one thing in progress; a short
 * `NessieSection` of the most urgent rows with a header link to the full list. A dashboard links
 * out; it does not grow its own detail.
 */
@Composable
internal fun DashboardExample(onBack: () -> Unit) {
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { delay(REFRESH_MILLIS) },
        topBar = {
            NessieTopBar(
                "Home",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(
                    NessieBarAction(NessieIconName.Notifications, "Alerts", badge = 3, onClick = noop),
                ),
            )
        },
    ) {
        NessiePageHeader("Good morning, Ana", subtitle = "Three things need you today.")
        NessiePageMargin {
            NessieStatGrid {
                NessieStatTile("Awaiting approval", "3", caption = "Oldest 2 days", tone = NessieTone.Warning)
                NessieStatTile("Overdue invoices", "5", caption = "£11,240 outstanding", tone = NessieTone.Danger)
                NessieStatTile("Open tickets", "42", caption = "6 due today")
                NessieStatTile("Cash", "£18.4k", caption = "+£2.1k this week", tone = NessieTone.Success)
            }
        }
        NessiePageMargin {
            NessieCard {
                NessieCardHeader("Importing contacts", eyebrow = "Running", status = "35%", tone = NessieTone.Info)
                NessieProgressBar(0.35f, "350 of 1,000 contacts")
                NessieLink("See what was skipped", noop)
            }
        }
        NessieSectionHeader("Needs you", count = 3, trailing = { NessieLink("Show all", noop) })
        NessiePageMargin {
            NessieCard {
                NessieCardHeader("Today’s schedule")
                NessieCalendarGrid(calendarTicks, calendarLanes {})
                NessieCardHeader("Tickets this week")
                NessieTrendChart("Closed tickets", trendSeries, trendPoints)
                trendValues.forEach { (day, value) -> NessieListRow(day, meta = value.toString()) }
            }
        }
        NessieSection {
            NessieListRow(
                "Send the renewal reminder?",
                subtitle = "Billing agent · 14 customers",
                leading = NessieRowLeading.Icon(NessieIconName.Mail, NessieTone.Warning),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
            NessieListRow(
                "Refund for order 7731",
                subtitle = "Support agent · £86.00",
                leading = NessieRowLeading.Icon(NessieIconName.Credits, NessieTone.Warning),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
            NessieListRow(
                "Mailbox stopped syncing",
                subtitle = "Since Tuesday",
                leading = NessieRowLeading.Icon(NessieIconName.Mailboxes, NessieTone.Danger),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
        }
    }
}
