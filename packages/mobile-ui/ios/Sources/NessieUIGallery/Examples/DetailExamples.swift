import NessieUI
import SwiftUI

/// One thing and what you can do with it. Copy this for a ticket, an invoice, a client, a computer.
///
/// Structure: a grouped `NessieScreen`; a `NessiePageHeader` naming the thing with its status pill
/// under it; a notice only when something needs the reader; facts in grouped `NessieSection`s of
/// `NessieValueRow`s; history as `NessieTimelineItem`s; the actions that finish the screen in a
/// `nessieBottomBar`, everything else in the top bar’s More menu.
struct DetailExample: View {
  @State private var confirmVoid = false
  @State private var toast: NessieToast?

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessiePageHeader("Brightwater Ltd", subtitle: "INV-20418 · £4,120.00", eyebrow: "Invoice")
      HStack(spacing: NessieSpace.s8) {
        NessiePill("Overdue", tone: .danger, icon: .warning)
        NessiePill("Sent 2 Dec")
      }
      .nessiePageMargin()
      NessieNotice("Payment is 6 days late. A reminder has not been sent yet.", tone: .warning) {
        NessieButton("Send reminder", variant: .tinted, size: .compact) { toast = NessieToast("Reminder sent") }
      }
      .nessiePageMargin()
      NessieHTMLPreview(html: "<h2>Renewal reminder</h2><p>Your plan renews on <strong>Friday</strong>.</p>")
        .frame(height: 160)
      NessieSection("Details") {
        NessieValueRow("Customer", value: "Brightwater Ltd")
        NessieValueRow("Due", value: "12 Dec 2026", tone: .danger)
        NessieValueRow("Reference", value: "INV-20418", isMonospaced: true)
        NessieListRow("Owner", leading: .none, accessory: .value("Ana Novak")) {}
      }
      NessieSection("Files") {
        NessieListRow("INV-20418.pdf", subtitle: "212 KB", leading: .icon(.fileText), accessory: .chevron) {}
      }
      NessieSectionHeader("History")
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        NessieTimelineItem("Marked overdue", meta: "12 Dec", tone: .danger)
        NessieTimelineItem("Viewed by the customer", meta: "3 Dec")
        NessieTimelineItem("Sent by Billing agent", meta: "2 Dec", tone: .success, isLast: true)
      }
      .nessiePageMargin()
    }
    .nessieBottomBar {
      NessieButtonRow {
        NessieButton("Record payment", variant: .primary, fullWidth: true) {}
        NessieButton("Message", icon: .message, fullWidth: true) {}
      }
    }
    .nessieTopBar(
      "Invoice", actions: [NessieBarAction(.share, label: "Share") {}],
      overflow: [
        [NessieMenuItem("Duplicate", icon: .copy) {}],
        [NessieMenuItem("Void invoice", icon: .trash, destructive: true) { confirmVoid = true }]
      ]
    )
    .nessieConfirm(
      "Void this invoice?", isPresented: $confirmVoid, message: "The customer is told it no longer needs paying.",
      confirmTitle: "Void invoice", cancelTitle: "Keep invoice"
    ) { toast = NessieToast("Invoice voided") }
    .nessieToast($toast)
  }
}

/// The front page of a section: what needs attention, in numbers and a short list.
///
/// Structure: a grouped `NessieScreen`; a `NessieStatGrid` of the numbers someone acts on, each
/// tile a count with its consequence; a `NessieCard` for the one thing in progress; a short
/// `NessieSection` of the most urgent rows with a header link to the full list. A dashboard links
/// out; it does not grow its own detail.
struct DashboardExample: View {
  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: exampleReload) {
      NessiePageHeader("Good morning, Ana", subtitle: "Three things need you today.")
      NessieStatGrid {
        NessieStatTile("Awaiting approval", value: "3", caption: "Oldest 2 days", tone: .warning)
        NessieStatTile("Overdue invoices", value: "5", caption: "£11,240 outstanding", tone: .danger)
        NessieStatTile("Open tickets", value: "42", caption: "6 due today")
        NessieStatTile("Cash", value: "£18.4k", caption: "+£2.1k this week", tone: .success)
      }
      .nessiePageMargin()
      NessieCard {
        NessieCardHeader("Importing contacts", eyebrow: "Running", status: "35%", tone: .info)
        NessieProgressBar(value: 0.35, label: "350 of 1,000 contacts")
        NessieLink("See what was skipped") {}
      }
      .nessiePageMargin()
      NessieSectionHeader("Needs you", count: 3) { NessieLink("Show all") {} }
      NessieCard {
        NessieCardHeader("Today’s schedule")
        NessieCalendarGrid(ticks: calendarTicks, lanes: calendarLanes { _ in })
        NessieCardHeader("Tickets this week")
        NessieTrendChart("Closed tickets", series: trendSeries, points: trendPoints)
        ForEach(trendValues.indices, id: \.self) { index in
          NessieValueRow(trendValues[index].0, value: trendValues[index].1.formatted())
        }
      }.nessiePageMargin()
      NessieSection {
        NessieListRow(
          "Send the renewal reminder?", subtitle: "Billing agent · 14 customers",
          leading: .icon(.mail, tone: .warning), accessory: .chevron
        ) {}
        NessieListRow(
          "Refund for order 7731", subtitle: "Support agent · £86.00", leading: .icon(.credits, tone: .warning),
          accessory: .chevron
        ) {}
        NessieListRow(
          "Mailbox stopped syncing", subtitle: "Since Tuesday", leading: .icon(.mailboxes, tone: .danger),
          accessory: .chevron
        ) {}
      }
    }
    .nessieTopBar("Home", leading: .menu({}), actions: [NessieBarAction(.notifications, label: "Alerts", badge: 3) {}])
  }
}

/// Stands in for a reload. Passed by name because a content closure follows it.
@Sendable private func exampleReload() async {
  try? await Task.sleep(nanoseconds: 500_000_000)
}
