import NessieUI
import QuickLook
import SwiftUI

/// Charges and legal invoices of one month.
struct OrgBillingInvoices: View {
  let session: AdminSession
  @State private var month = OrgBillingInvoices.now
  @State private var selected: ChatValue?

  /// `YYYY-MM` of the billing calendar, which is kept in UTC.
  private static var now: String { String(ISO8601DateFormatter().string(from: Date()).prefix(7)) }

  var body: some View {
    let mode = OrgBillingHistoryMode(session)
    OrgScreen(session: session, title: adminText("billing.invoices.title")) {
      if let name = OrgBillings.historyMode(session, mode.name) { OrgNote(name) }
      OrgBillingGate(
        session: session, failure: adminText("billing.invoices.unavailable"),
        denied: adminText("billing.invoices.managerOnly")
      ) {
        months
        OrgFeed(
          session: session, path: OrgBillings.path("/invoices?charge_month=" + month) + mode.query,
          failure: adminText("billing.invoices.unavailable"),
          refusal: {
            $0.code == "BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED"
              ? adminText("billing.invoices.pendingReconciliation") : nil
          },
          key: "invoice_id", more: adminText("billing.invoices.loadOlder"),
          page: { ($0["data"]["invoices"].items, $0["data"]["next_cursor"].text) },
          content: list)
      }
    }
    .nessieSheet(
      selected.map(OrgInvoice.title) ?? "", isPresented: .orgPresent($selected), size: .large
    ) {
      if let selected {
        OrgInvoice(session: session, invoiceID: selected["invoice_id"].text, month: month, mode: mode)
      }
    }
  }

  @ViewBuilder private var months: some View {
    let year = Int(month.prefix(4)) ?? 0
    let years = [year - 1, year, year + 1].map(String.init)
    NessieSegmentedControl(
      adminText("billing.invoices.month"),
      selection: Binding(get: { String(year) }, set: { month = $0 + String(month.suffix(3)) }),
      options: years.map { NessieOption($0, $0) }
    )
    .nessiePageMargin()
    OrgSelect(
      label: adminText("billing.invoices.month"), value: month,
      options: (1...12).map { index in
        NessieOption(String(month.prefix(5)) + String(format: "%02d", index), monthName(index))
      }
    ) { month = $0 }
  }

  private func monthName(_ index: Int) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = chatLocale()
    return calendar.standaloneMonthSymbols[index - 1]
  }

  @ViewBuilder private func list(_ invoices: [ChatValue]) -> some View {
    if invoices.isEmpty {
      NessieEmptyState(adminText("billing.invoices.empty"), icon: .file)
    } else {
      NessieSection(footer: OrgBillings.historyIntro(session, adminText("billing.invoices.intro"))) {
        ForEach(invoices, id: \.self) { invoice in
          NessieListRow(
            OrgInvoice.title(invoice),
            subtitle: [
              String(invoice["charged_at"].text.prefix(10)), OrgInvoice.status(invoice), total(invoice),
            ].filter { !$0.isEmpty }.joined(separator: " · "), accessory: .chevron, subtitleLines: 3
          ) { selected = invoice }
        }
      }
    }
  }

  private func total(_ invoice: ChatValue) -> String {
    if invoice["kind"].text == "credit_note" {
      let owed = invoice["totals"]["customer_credit_due"]["display"].text
      return owed.isEmpty ? "" : adminText("billing.invoices.creditDue", ["amount": owed])
    }
    return adminText(
      "billing.invoices.paidThisMonth", ["amount": invoice["payments_in_charge_month"]["display"].text])
  }
}

private struct OrgInvoice: View {
  let session: AdminSession
  let invoiceID: String
  let month: String
  let mode: OrgBillingHistoryMode
  @StateObject private var opener = OrgFileOpener()

  static func title(_ invoice: ChatValue) -> String {
    let number = invoice["number"].text
    let kind = invoice["kind"].text
    return adminText("billing.invoices.kind.\(kind)") + " · "
      + (number.isEmpty ? adminText("billing.invoices.pendingDocument") : number)
  }

  static func status(_ invoice: ChatValue) -> String {
    let status = invoice["status"].text
    return adminText("billing.invoices.status.\(status)")
  }

  var body: some View {
    OrgLoaded(
      session: session,
      path: OrgBillings.path("/invoices/detail?invoice_id=" + orgQuery(invoiceID) + "&charge_month=" + month)
        + mode.query,
      failure: adminText("billing.invoices.unavailable")
    ) { answer, _ in
      let invoice = answer["data"]
      NessieSection {
        NessieListRow(
          Self.status(invoice), subtitle: String(invoice["charged_at"].text.prefix(10)), leading: .icon(.file))
        ForEach(amounts(invoice), id: \.self) { NessieListRow($0) }
      }
      NessieSection(adminText("billing.invoices.charges")) {
        ForEach(invoice["charges"].items, id: \.self) { charge in
          let bought = charge["credits_purchased"].text
          NessieListRow(
            charge["label"].text,
            subtitle: bought.isEmpty
              ? nil : adminText("billing.invoices.creditsPurchased", ["amount": OrgFormat.decimal(bought)]),
            accessory: .value(charge["amount"]["display"].text))
        }
      }
      if invoice["document"] != .null, invoice["document_available"].yes {
        OrgButton(title: downloadTitle(invoice), primary: true, loading: opener.running != nil) { download(invoice) }
      } else {
        OrgNote(adminText("billing.invoices.pendingDocument"))
      }
      if opener.failed != nil { OrgNote(adminText("billing.cycles.downloadError"), tone: .danger) }
    }
    .quickLookPreview($opener.preview)
  }

  private func amounts(_ invoice: ChatValue) -> [String] {
    let totals = invoice["totals"]
    func shown(_ value: ChatValue) -> [String: String] { ["amount": value["display"].text] }
    let taxed = totals["tax"]["display"].text
    let tax = adminText(
      "billing.invoices.tax", ["amount": taxed.isEmpty ? adminText("billing.invoices.unconfirmed") : taxed])
    if invoice["kind"].text == "credit_note" {
      let owed = totals["customer_credit_due"]
      return [adminText("billing.invoices.creditNoteAmount", shown(totals["gross_total"]))]
        + (owed == .null ? [] : [adminText("billing.invoices.creditDue", shown(owed))]) + [tax]
    }
    let refunded = totals["refunded_amount"]
    let none = ["", "0"].contains(refunded["amount_minor"].text)
    return [
      adminText("billing.invoices.paidThisMonth", shown(invoice["payments_in_charge_month"])),
      adminText("billing.invoices.gross", shown(totals["gross_total"])), tax,
      adminText("billing.invoices.totalPaid", shown(totals["total_paid"])),
    ] + (none ? [] : [adminText("billing.invoices.refunded", shown(refunded))])
      + [adminText("billing.invoices.outstanding", shown(totals["outstanding"]))]
  }

  private func downloadTitle(_ invoice: ChatValue) -> String {
    if opener.running != nil { return adminText("billing.cycles.downloading") }
    return invoice["kind"].text == "credit_note"
      ? adminText("billing.invoices.downloadCreditNote") : adminText("billing.invoices.download")
  }

  private func download(_ invoice: ChatValue) {
    let safe = invoiceID.map { $0.isASCII && ($0.isLetter || $0.isNumber || "_-".contains($0)) ? $0 : "_" }
    let document = invoice["document"]["document_id"].text
    opener.open(invoiceID, name: "invoice-\(String(safe)).pdf") {
      try await OrgBillings.document(
        session, "/invoices/download", ["invoice_id": invoiceID, "document_id": document], to: $0)
    }
  }
}
