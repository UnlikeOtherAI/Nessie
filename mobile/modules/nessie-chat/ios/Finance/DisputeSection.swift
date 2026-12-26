import NessieUI
import SwiftUI

struct DisputeSection: View {
  let owner: InvoiceDisputes
  let current: () -> Bool
  @State private var editing: String?
  @State private var changed = false
  private var allowed: Bool { owner.read.books.allows("invoice", "edit") }

  var body: some View {
    NessieSection(disputeCopy("title")) {
      NessieNotice(disputeCopy("coverage"))
      let session = owner.read.session
      FinanceRead(session: session, failureKey: issuedFailure, load: owner.history) { history, valid, reload in
        NessieValueRow(disputeCopy("recordedAmount"), value: financeAmount(history.total))
        if changed { NessieNotice(disputeCopy("changed")) }
        let target = history.rows.first { $0.id == editing && $0.resolution == .null }
        let form = DisputeForm(owner: owner, history: history, target: target?.dispute ?? .null,
                               current: { current() && valid() && allowed }, close: { refresh, stale in
          editing = nil
          changed = stale
          if refresh { reload() }
        }, input: DisputeInput(date: history.today))
        if allowed, let editing {
          if editing.isEmpty {
            form
          } else if target == nil {
            NessieNotice(disputeCopy("changed"))
            NessieButton(disputeCopy("close")) { self.editing = nil }
          }
        } else if allowed {
          NessieButton(disputeCopy("record")) {
            if current() && valid() { changed = false; editing = "" }
          }
        }
        if history.rows.isEmpty { NessieEmptyState(disputeCopy("empty")) }
        ForEach(history.rows) { row in
          details(row)
          if allowed && editing == nil && row.resolution == .null {
            NessieButton(disputeCopy("resolve")) {
              if current() && valid() { changed = false; editing = row.id }
            }
          }
          // Its form stands where Resolve was pressed.
          if allowed && row.id == target?.id { form }
        }
      }
    }
  }

  @ViewBuilder private func details(_ entry: DisputeEntry) -> some View {
    let item = entry.dispute
    let amount = NSDecimalNumber(decimal: entry.amount).stringValue
    NessieValueRow(disputeCopy("date"), value: financeDate(item["effectiveDate"].text))
    NessieValueRow(disputeCopy("reason"), value: item["reason"].text)
    NessieValueRow(disputeCopy("reference"), value: item["evidence"]["reference"].text)
    NessieValueRow(disputeCopy("amount"), value: financeAmount(item, amount: amount))
    let resolution = entry.resolution
    if resolution == .null {
      NessieValueRow(disputeCopy("status"), value: disputeCopy("open"))
    } else {
      let date = financeDate(resolution["effectiveDate"].text)
      let status = [disputeCopy("resolvedOn", ["date": date]), resolution["reason"].text,
                    resolution["evidence"]["reference"].text].joined(separator: "\n")
      NessieValueRow(disputeCopy("status"), value: status)
    }
  }
}

private struct DisputeForm: View {
  let owner: InvoiceDisputes
  let history: DisputeHistory
  let target: ChatValue
  let current: () -> Bool
  let close: (Bool, Bool) -> Void
  @State var input: DisputeInput
  @State private var start: DisputeInput?
  @State private var pending = ChatValue.null
  @State private var failure = ""
  @State private var busy = false

  var body: some View {
    let parts = target == .null ? owner.parts() : []
    let command = pending == .null ? input.request(owner, history: history, target: target, parts: parts) : pending
    Group {
      if target == .null {
        NessieNotice(disputeCopy("amountsHelp"))
        ForEach(parts.indices, id: \.self) { index in
          let label = parts[index].label
          NessieFormField(label) {
            let amount = Binding(get: { input.amounts[index] ?? "" }, set: { input.amounts[index] = $0 })
            NessieTextField(label, text: amount)
          }
        }
      } else { NessieNotice(disputeCopy("resolveReason", ["reason": target["reason"].text])) }
      FinanceDayInput(label: disputeCopy("date"), value: $input.date, required: true)
      let minDay = target == .null ? owner.firstDay : target["effectiveDate"].text
      NessieNotice(financeDate(minDay) + " – " + financeDate(history.today))
      if input.date < minDay || input.date > history.today { NessieNotice(disputeCopy("invalidDate")) }
      NessieFormField(disputeCopy("reason"), isRequired: true) {
        NessieTextArea(disputeCopy("reason"), text: $input.reason)
      }
      NessieFormField(disputeCopy("reference"), isRequired: true) {
        NessieTextField(disputeCopy("reference"), text: $input.reference)
      }
      NessieNotice(disputeCopy("referenceHelp"))
    }.disabled(busy || pending != .null)
    if !failure.isEmpty { NessieNotice(disputeCopy(failure)) }
    if busy { NessieSpinner(disputeCopy("saving")) }
    let action = target == .null ? "record" : "resolve"
    NessieButton(disputeCopy(pending == .null ? action : "retrySave"), variant: .primary) {
      if let command, !busy, current() { submit(command) }
    }.disabled(busy || command == nil)
    NessieButton(pending == .null ? draftCopy("cancel") : disputeCopy("checkHistory")) {
      close(pending != .null, false)
    }.disabled(busy)
      .financeUnsaved(pending == .null && start.map { $0 != input } ?? false)
      .onAppear { if start == nil { start = input } }
  }

  private func submit(_ command: ChatValue) {
    pending = command
    busy = true
    failure = ""
    Task { @MainActor in
      defer { busy = false }
      do {
        try await owner.submit(command, current: current)
        if current() { close(true, false) }
      } catch {
        guard current() else { return }
        failure = InvoiceDisputes.failure(error)
        if failure != "unconfirmed" { pending = .null }
        if failure == "changed" { close(true, true) }
      }
    }
  }
}
