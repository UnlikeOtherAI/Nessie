import NessieUI
import QuickLook
import SwiftUI

/// The mode a billing history was opened for, carried by its address.
struct OrgBillingHistoryMode {
  let name: String

  init(_ session: AdminSession) {
    let asked = session.query["billing_mode"] ?? ""
    name = ["live", "sandbox"].contains(asked) ? asked : ""
  }

  var query: String { name.isEmpty ? "" : "&billing_mode=" + name }
}

/// Monthly charges and their documents.
struct OrgBillingCycles: View {
  let session: AdminSession
  @State private var selected: ChatValue?

  var body: some View {
    let mode = OrgBillingHistoryMode(session)
    OrgScreen(session: session, title: adminText("billing.cycles.title")) {
      if let name = OrgBillings.historyMode(session, mode.name) { OrgNote(name) }
      OrgBillingGate(
        session: session, failure: adminText("billing.cycles.unavailable"),
        denied: adminText("billing.cycles.managerOnly")
      ) {
        NessieSection {
          NessieListRow(adminText("billing.invoices.view"), leading: .icon(.file), accessory: .chevron) {
            session.open("/admin/billing/invoices" + (mode.name.isEmpty ? "" : "?billing_mode=" + mode.name))
          }
        }
        OrgFeed(
          session: session, path: OrgBillings.path("/cycles") + mode.query,
          failure: adminText("billing.cycles.unavailable"), key: "cycle_id",
          more: adminText("billing.cycles.loadOlder"),
          page: { ($0["data"]["cycles"].items, $0["data"]["next_cursor"].text) },
          content: list)
      }
    }
    .nessieSheet(selected?["period"]["month"].text ?? "", isPresented: .orgPresent($selected), size: .large) {
      if let selected {
        OrgCycle(session: session, cycleID: selected["cycle_id"].text, mode: mode)
      }
    }
  }

  @ViewBuilder private func list(_ cycles: [ChatValue]) -> some View {
    if cycles.isEmpty {
      NessieEmptyState(adminText("billing.cycles.empty"), icon: .calendar)
    } else {
      NessieSection(footer: OrgBillings.historyIntro(session, adminText("billing.cycles.intro"))) {
        ForEach(cycles, id: \.self) { cycle in
          let due = cycle["state"].text == "voided"
            ? [] : cycle["totals"].items.map { $0["total_due"]["display"].text }
          NessieListRow(
            cycle["period"]["month"].text + " · " + OrgCycle.scope(cycle),
            subtitle: ([OrgCycle.state(cycle)] + due).joined(separator: " · "), accessory: .chevron
          ) { selected = cycle }
        }
      }
    }
  }
}

private struct OrgCycle: View {
  let session: AdminSession
  let cycleID: String
  let mode: OrgBillingHistoryMode
  @StateObject private var opener = OrgFileOpener()

  static func state(_ cycle: ChatValue) -> String {
    switch cycle["state"].text {
    case "open_preview": return adminText("billing.cycles.openPreview")
    case "pending_reconciliation": return adminText("billing.cycles.pendingReconciliation")
    case "finalized": return adminText("billing.cycles.finalized")
    case "adjusted": return adminText("billing.cycles.adjusted")
    default: return adminText("billing.cycles.voided")
    }
  }

  static func scope(_ cycle: ChatValue) -> String {
    cycle["scope"]["cycle_scope"].text == "team"
      ? adminText("billing.cycles.team") : adminText("billing.cycles.organisation")
  }

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.path("/cycles/detail?cycle_id=" + orgQuery(cycleID)) + mode.query,
      failure: adminText("billing.cycles.unavailable")
    ) { answer, _ in
      let cycle = answer["data"]
      let voided = cycle["state"].text == "voided"
      NessieSection {
        NessieListRow(
          Self.state(cycle),
          subtitle: Self.scope(cycle) + " · " + OrgFormat.utcDay(cycle["period"]["starts_at"].text) + " – "
            + OrgFormat.utcDay(cycle["period"]["ends_at"].text) + " UTC",
          leading: .icon(.calendar), subtitleLines: 3)
        ForEach(cycle["totals"].items, id: \.self) { totals($0, voided: voided) }
      }
      if voided { OrgNote(adminText("billing.cycles.voidedNoDue")) }
      subscription(cycle, voided: voided)
      usage(cycle, voided: voided)
      credits(cycle["credits"], voided: voided)
      documents(cycle, voided: voided)
      let adjustments = cycle["adjustments"].items.map { $0["customer_amount"]["display"].text }
      if !adjustments.isEmpty {
        NessieSection {
          NessieListRow(
            adminText("billing.cycles.adjustments"), subtitle: adjustments.joined(separator: " · "), subtitleLines: 6)
        }
      }
    }
    .quickLookPreview($opener.preview)
  }

  @ViewBuilder private func totals(_ total: ChatValue, voided: Bool) -> some View {
    if !voided {
      NessieListRow(
        adminText(
          "billing.cycles.totals",
          [
            "subscription": total["subscription"]["display"].text, "usage": total["usage_charge"]["display"].text,
            "credits": total["credits_applied"]["display"].text, "due": total["total_due"]["display"].text,
            "paid": total["total_paid"]["display"].text, "outstanding": total["outstanding"]["display"].text,
          ]), titleLines: 6)
    }
    let owed = total["customer_credit_due"]["display"].text
    if !owed.isEmpty { NessieListRow(adminText("billing.cycles.customerCreditDue", ["amount": owed])) }
  }

  @ViewBuilder private func subscription(_ cycle: ChatValue, voided: Bool) -> some View {
    let lines = cycle["subscription_lines"].items
    if !lines.isEmpty {
      NessieSection(
        voided ? adminText("billing.cycles.historicalSubscription") : adminText("billing.cycles.subscription")
      ) {
        ForEach(lines, id: \.id) { line in
          NessieListRow(
            line["label"].text,
            subtitle: ([terms(line)] + line["intervals"].items.map(interval)).joined(separator: "\n"),
            accessory: .value(line["customer_charge"]["display"].text), subtitleLines: 20)
        }
      }
    }
  }

  private func terms(_ line: ChatValue) -> String {
    let price = line["unit_price"]["display"].text
    guard line["charge_basis"].text == "per_seat" else {
      return adminText("billing.cycles.flatTerms", ["price": price])
    }
    return adminText(
      "billing.cycles.seatTerms",
      [
        "price": price, "quantity": OrgFormat.number(line["quantity"].orgNumber ?? 0),
        "policy": line["seat_policy"].text == "fixed"
          ? adminText("billing.cycles.fixedSeats") : adminText("billing.cycles.automaticSeats"),
        "timing": line["seat_timing"].text == "prorated"
          ? adminText("billing.cycles.prorated") : adminText("billing.cycles.fullMonth"),
      ])
  }

  private func interval(_ interval: ChatValue) -> String {
    adminText(
      "billing.cycles.interval",
      [
        "quantity": OrgFormat.number(interval["quantity"].orgNumber ?? 0),
        "start": OrgFormat.utcDay(interval["starts_at"].text), "end": OrgFormat.utcDay(interval["ends_at"].text),
      ]) + " UTC"
  }

  @ViewBuilder private func usage(_ cycle: ChatValue, voided: Bool) -> some View {
    let lines = cycle["usage_lines"].items
    if !lines.isEmpty {
      NessieSection(
        voided ? adminText("billing.cycles.historicalUsageCharges") : adminText("billing.cycles.usageCharges")
      ) {
        ForEach(lines, id: \.id) { line in
          let charge = line["customer_charge"]["display"].text
          NessieListRow(
            line["label"].text, subtitle: consumed(line["credits_consumed"].text, voided: voided),
            accessory: .value(charge.isEmpty ? adminText("billing.cycles.chargeUnconfirmed") : charge),
            subtitleLines: 3)
        }
      }
    }
  }

  private func consumed(_ credits: String, voided: Bool) -> String {
    let amount = ["amount": credits.isEmpty ? adminText("billing.cycles.pending") : OrgFormat.decimal(credits)]
    return voided
      ? adminText("billing.cycles.historicalCredits", amount) : adminText("billing.cycles.credits", amount)
  }

  private func credits(_ credits: ChatValue, voided: Bool) -> some View {
    let opening = credits["opening_balance"].text
    let closing = credits["closing_balance"].text
    return NessieSection {
      NessieListRow(consumed(credits["consumed"].text, voided: voided), leading: .icon(.credits))
      if !opening.isEmpty {
        NessieListRow(adminText("billing.cycles.openingBalance", ["amount": OrgFormat.decimal(opening)]))
      }
      if !closing.isEmpty {
        NessieListRow(adminText("billing.cycles.closingBalance", ["amount": OrgFormat.decimal(closing)]))
      }
    }
  }

  @ViewBuilder private func documents(_ cycle: ChatValue, voided: Bool) -> some View {
    let documents = cycle["documents"].items
    if !documents.isEmpty || !voided {
      NessieSection(adminText("billing.cycles.documents")) {
        if documents.isEmpty { NessieListRow(adminText("billing.cycles.noDocuments")) }
        ForEach(documents, id: \.self) { row($0, month: cycle["period"]["month"].text) }
      }
      if opener.failed != nil { OrgNote(adminText("billing.cycles.downloadError"), tone: .danger) }
    }
  }

  private func row(_ document: ChatValue, month: String) -> some View {
    let id = document["document_id"].text
    let format = document["format"].text
    let ready = document["state"].text == "available" && document["download_action"] != .null
    return NessieListRow(
      [kind(document), document["number"].text].filter { !$0.isEmpty }.joined(separator: " · "),
      subtitle: !ready
        ? adminText("billing.cycles.pending")
        : opener.running == id
          ? adminText("billing.cycles.downloading")
          : adminText("billing.cycles.download", ["format": format.uppercased()]),
      leading: .icon(ready ? .download : .clock, tone: ready ? .accent : .neutral),
      action: ready
        ? {
          opener.open(id, name: "billing-\(month)-\(document["kind"].text).\(format)") {
            try await OrgBillings.document(
              session, "/cycles/download",
              ["cycle_id": cycleID, "document_id": id, "billing_mode": mode.name].filter { !$0.value.isEmpty }, to: $0)
          }
        } : nil)
  }

  private func kind(_ document: ChatValue) -> String {
    switch document["kind"].text {
    case "monthly_invoice": return adminText("billing.cycles.monthly_invoice")
    case "top_up_invoice": return adminText("billing.cycles.top_up_invoice")
    case "credit_note": return adminText("billing.cycles.credit_note")
    default: return adminText("billing.cycles.usage_breakdown")
    }
  }
}

extension OrgBillings {
  /// Fetches a document, which the server only hands to a POST.
  static func document(_ session: AdminSession, _ tail: String, _ body: [String: String], to url: URL) async throws {
    let data = try await session.api.previewBytes(base + tail, body: JSONSerialization.data(withJSONObject: body))
    try data.write(to: url, options: .completeFileProtection)
  }
}
