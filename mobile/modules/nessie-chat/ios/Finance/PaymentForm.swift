import NessieUI
import SwiftUI

struct PaymentAction: View {
  let order: PaymentOrder
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var editing = false

  var body: some View {
    if order.book.allows(order.action.rawValue) {
      if editing && journal.available {
        PaymentForm(order: order, journal: journal, current: current).id(order.key)
        NessieButton(draftCopy("cancel")) { editing = false }.disabled(journal.busy).nessiePageMargin()
      } else {
        NessieButton(order.action.title) { if current() { editing = true } }
          .disabled(!journal.available).nessiePageMargin()
      }
    }
  }
}

@MainActor
private final class PaymentBuffer: ObservableObject {
  @Published var input = ChatValue.null
  @Published var storage = ""
  @Published var saving = false
  private var previous: Data?
  private var writer: Task<Void, Never>?

  func restore(_ order: PaymentOrder, journal: PaymentJournal) async {
    do {
      guard !order.book.session.sessionID.isEmpty else { throw DraftStateError("storage") }
      let bytes = try await FinanceDeviceStore.documents.read(order.slot)
      try Task.checkCancellation()
      previous = bytes
      if let bytes {
        let saved = try JSONDecoder().decode(ChatValue.self, from: bytes)
        guard UUID(uuidString: saved["draft"].text) != nil, saved["scope"].text == order.key else {
          throw DraftStateError("storage")
        }
        if !journal.committed(saved["draft"].text) { input = saved; return }
      }
      input = .reference(["draft": UUID().uuidString.lowercased(), "scope": order.key])
    } catch { if !Task.isCancelled { storage = "storage" } }
  }

  func change(_ value: ChatValue, slot: FinanceSlot) {
    guard storage.isEmpty else { return }
    input = value
    saving = true
    let before = writer
    writer = Task {
      await before?.value
      guard storage.isEmpty else { return }
      do {
        let bytes = try value.documentData()
        try await FinanceDeviceStore.documents.replace(slot, expected: previous, bytes: bytes)
        previous = bytes
        if value == input { saving = false }
      } catch {
        storage = (error as? DraftStateError)?.state == "mismatch" ? "changed" : "storage"
      }
    }
  }
}

struct PaymentForm: View {
  let order: PaymentOrder
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @StateObject private var form = PaymentBuffer()
  @State private var picker = ""
  @State private var intent: PaymentIntent?
  @State private var problem = ""
  @State private var loading = false
  @State private var shown = false
  private var action: PaymentOperation { order.action }
  private var session: FinanceSession { order.book.session }

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if !form.storage.isEmpty {
        NessieNotice(form.storage == "storage" ? draftCopy("states.storage") : settlementCopy("states.changed"))
      } else if form.input == .null {
        NessieSpinner(settlementCopy("states.pending"))
      } else if !picker.isEmpty {
        directory
      } else if let intent, journal.available {
        NessieSection(settlementCopy("reviewTitle")) {
          PaymentFacts(book: order.book, action: action, command: intent.command, words: intent.review,
                       current: current)
          NessieButton(L("Back")) { self.intent = nil }
          NessieButton(settlementCopy("confirm"), variant: .primary) {
            guard current(), journal.available else { return }
            self.intent = nil
            journal.run(order.book, mode: .submit, intent: intent, current: current)
          }
        }
      } else {
        editor.disabled(loading || !journal.available)
      }
    }
    .task { shown = true; await form.restore(order, journal: journal) }
    .onDisappear { shown = false }
    .onChange(of: order.sequence) { _, _ in intent = nil }
    .onChange(of: journal.available) { _, available in if !available { intent = nil } }
  }

  private var editor: some View {
    NessieSection(action.title) {
      NessieNotice(action.meaning)
      if action == .record {
        party("debtor", choose: "chooseDebtor")
        field("payerDescription")
        party("payer", choose: "choosePayer")
        let label = settlementCopy("fields.currency")
        NessieFormField(label, isRequired: true) {
          NessieSelect(label, selection: binding("currency"), options: financeCurrencies.map { NessieOption($0, $0) })
        }
      }
      if action == .reverse {
        NessieNotice(settlementCopy("fullReversal"))
        field("reason")
      } else {
        if action != .record { NessieValueRow(settlementCopy("fields.currency"), value: order.currency) }
        field("amount")
      }
      FinanceDayInput(label: settlementCopy("fields.date"), value: binding("date"), required: true)
      if action == .allocate {
        NessieNotice(settlementCopy("unknownDispute"))
        field("disputedAmount", required: false)
      }
      if action == .record || action == .refund {
        NessieNotice(settlementCopy("statementReferenceHelp"))
        field("statement", label: settlementCopy("statementReference"))
      }
      if !problem.isEmpty { NessieNotice(settlementCopy("states." + problem)) }
      if loading { NessieSpinner(settlementCopy("states.pending")) }
      NessieButton(settlementCopy("review"), action: review).disabled(form.saving)
    }
  }

  private func party(_ name: String, choose: String) -> some View {
    let label = form.input[name]["label"].text
    let empty = name == "payer" ? "unlinkedPayer" : "missingDebtor"
    return Group {
      NessieValueRow(settlementCopy("fields." + name), value: label.isEmpty ? settlementCopy(empty) : label)
      NessieButton(settlementCopy(choose)) { if current() { picker = name } }
      if name == "payer" && !label.isEmpty {
        NessieButton(settlementCopy("unlinkPayer")) { edit(name, nil) }
      }
    }
  }

  private var directory: some View {
    let name = picker
    return Group {
      NessieButton(L("Back")) { picker = "" }.nessiePageMargin()
      FinanceCustomers(session: session, choose: { row in
        guard current(), picker == name, journal.available else { return }
        edit(name, .object(["label": .string(row.name), "reference": .reference(row.link.reference)]))
        picker = ""
      })
    }
  }

  private func field(_ name: String, label: String? = nil, required: Bool = true) -> some View {
    let title = label ?? settlementCopy("fields." + name)
    return NessieFormField(title, isRequired: required) { NessieTextField(title, text: binding(name)) }
  }

  private func binding(_ name: String) -> Binding<String> {
    Binding(get: { form.input[name].text }, set: { edit(name, .string($0)) })
  }

  private func edit(_ name: String, _ value: ChatValue?) {
    guard !loading, journal.available else { return }
    problem = ""
    intent = nil
    form.change(form.input.settingField(name, value), slot: order.slot)
  }

  private func review() {
    guard current(), journal.available, !loading, !form.saving else { return }
    loading = true
    problem = ""
    let input = form.input
    Task {
      defer { loading = false }
      do {
        let next = try await order.review(input)
        if shown && current() && journal.available && input == form.input { intent = next }
      } catch let failure as DraftStateError {
        problem = failure.state
      } catch { problem = "reviewUnavailable" }
    }
  }
}
