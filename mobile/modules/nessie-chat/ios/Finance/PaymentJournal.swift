import NessieUI
import SwiftUI

enum PaymentOperation: String, CaseIterable {
  case record = "settlement.record"
  case allocate = "allocation.create"
  case reverse = "allocation.reverse"
  case refund = "refund.record"

  var result: String {
    switch self {
    case .record: return "settlementId"
    case .allocate: return "allocationId"
    case .reverse: return "reversalId"
    case .refund: return "refundId"
    }
  }

  var endpoint: String {
    switch self {
    case .record: return "settlements"
    case .allocate: return "allocations"
    case .reverse: return "allocations/reverse"
    case .refund: return "refunds"
    }
  }

  var title: String { settlementCopy("actions." + rawValue) }
  var meaning: String {
    switch self {
    case .record: return settlementCopy("recordMeaning")
    case .allocate: return settlementCopy("allocationMeaning")
    case .reverse: return settlementCopy("reversalMeaning")
    case .refund: return settlementCopy("refundMeaning")
    }
  }

  static func refusal(_ error: Error) -> String? {
    guard let failure = error as? ChatFailure, failure.status == 404 || failure.status == 409 else { return nil }
    switch failure.code {
    case "FINANCE_NATIVE_ALLOCATION_CAPACITY_EXCEEDED": return "capacity"
    case "FINANCE_NATIVE_ALLOCATION_STALE_SEQUENCE", "FINANCE_NATIVE_ALLOCATION_ALREADY_REVERSED",
         "FINANCE_NATIVE_ALLOCATION_SOURCE_KEY_CONFLICT", "FINANCE_NATIVE_ALLOCATION_RESULT_ID_CONFLICT",
         "FINANCE_NATIVE_SETTLEMENT_SOURCE_COLLISION", "FINANCE_NATIVE_SETTLEMENT_SETTLEMENT_COLLISION",
         "FINANCE_NATIVE_STALE_ISSUER": return "conflict"
    case "FINANCE_NATIVE_ALLOCATION_INVALID_EFFECTIVE_DATE", "FINANCE_NATIVE_SETTLEMENT_CURRENCY_UNSUPPORTED",
         "FINANCE_NATIVE_SETTLEMENT_RECEIVED_DATE_INVALID": return "invalid"
    case "FINANCE_NATIVE_ALLOCATION_INVALID_HISTORY", "FINANCE_NATIVE_ALLOCATION_HISTORY_UNAVAILABLE":
      return "historical"
    case "FINANCE_NATIVE_ALLOCATION_SOURCE_NOT_FOUND", "FINANCE_NATIVE_ALLOCATION_INCOMPATIBLE_SCOPE",
         "FINANCE_NATIVE_ALLOCATION_EVIDENCE_UNAVAILABLE", "FINANCE_NATIVE_SETTLEMENT_SOURCE_CHANGED",
         "FINANCE_NATIVE_SETTLEMENT_SOURCE_UNAVAILABLE", "FINANCE_NATIVE_SETTLEMENT_SOURCE_RETENTION_UNAVAILABLE":
      return "source"
    default: return nil
    }
  }
}

struct PaymentIntent {
  let action: PaymentOperation
  let command: ChatValue
  let review: ChatValue
}

@MainActor
final class PaymentJournal: ObservableObject {
  @Published private(set) var ready = false
  @Published private(set) var busy = false
  @Published private(set) var revision = 0
  @Published private(set) var problem = ""
  @Published private(set) var entry = ChatValue.null
  private var state = ChatValue.null
  private var store: FinanceJournal?
  private var absentKey = ""
  private var visible = false
  var available: Bool { ready && !busy && entry == .null }
  var canRetry: Bool { !absentKey.isEmpty && absentKey == entry["command"]["key"].text }

  func committed(_ draft: String) -> Bool {
    state["history"].items.contains { $0["status"].text == "committed" && $0["review"]["draft"].text == draft }
  }

  /// The receipt the latest attempt just recorded, which the web offers to open.
  var recorded: String? {
    guard let item = state["history"].items.last, item["status"].text == "committed",
      item["operation"].text == PaymentOperation.record.rawValue else { return nil }
    let id = item["receipt"]["resultId"].text
    return id.isEmpty ? nil : id
  }

  func retire() { visible = false }

  func restore(_ book: SettlementBook) async {
    visible = true
    if busy { return }
    ready = false
    let results = Dictionary(uniqueKeysWithValues: PaymentOperation.allCases.map { ($0.rawValue, $0.result) })
    let journal = FinanceJournal(session: book.session, ledger: book.ledger, target: "ledger",
                                 action: "payments", sharedActions: results)
    store = journal
    do {
      let saved = try await journal.read()
      try Task.checkCancellation()
      let history = saved["history"].items
      guard history.count <= 1000, history.allSatisfy({ item in
        item["command"]["ledgerId"].text == book.ledger && results[item["operation"].text] != nil
      }) else { throw DraftStateError("storage") }
      state = saved
      entry = state["attempt"]
      absentKey = ""
      problem = ""
      if entry["receipt"] != .null { try await archive(journal, committed: true) }
      ready = true
    } catch { if !Task.isCancelled { problem = "storage" } }
  }

  func run(_ book: SettlementBook, mode: JournalMode, intent: PaymentIntent? = nil, current: @escaping () -> Bool) {
    guard let store, ready, !busy, current(), visible,
      let action = intent?.action ?? PaymentOperation(rawValue: entry["operation"].text),
      mode == .check || book.allows(action.rawValue), mode != .retry || canRetry,
      mode == .submit ? (intent != nil && entry == .null) : (intent == nil && entry != .null)
    else { return }
    busy = true
    absentKey = ""
    problem = ""
    Task {
      defer { busy = false }
      do {
        guard try await store.read() == state else { throw DraftStateError("mismatch") }
        if let intent {
          guard state["history"].items.count < 1000 else { throw DraftStateError("storage") }
          let saved = try await store.stage(intent.command, review: intent.review, previous: state,
                                            name: action.rawValue)
          state = saved
          entry = saved["attempt"]
        }
        let active = { self.visible && current() }
        state = try await store.finish(state, endpoint: action.endpoint, mode: mode, current: active)
        try await archive(store, committed: true)
        revision += 1
      } catch {
        await failed(error, mode: mode, store: store)
      }
    }
  }

  private func archive(_ store: FinanceJournal, committed: Bool) async throws {
    let item = state["attempt"].settingField("status", .string(committed ? "committed" : "refused"))
    let history = state["history"].items + [item]
    let saved = state.settingField("history", .array(history)).settingField("attempt", nil)
    state = try await store.save(saved, replacing: state)
    entry = .null
    problem = committed ? "committed" : ""
  }

  private func failed(_ error: Error, mode: JournalMode, store: FinanceJournal) async {
    let state = (error as? DraftStateError)?.state
    if state == "retryReady" {
      absentKey = entry["command"]["key"].text
      problem = "absent"
    } else if mode != .check, let reason = PaymentOperation.refusal(error) {
      do {
        try await archive(store, committed: false)
        problem = reason
      } catch { ready = false; problem = "storage" }
    } else if state == "mismatch" || state == "storage" || entry == .null {
      ready = false
      problem = state == "mismatch" ? "changed" : "storage"
    } else { problem = "unknown" }
  }
}

struct PaymentDesk<Content: View>: View {
  let book: SettlementBook
  let current: () -> Bool
  @ViewBuilder let content: (PaymentJournal) -> Content
  @StateObject private var journal = PaymentJournal()

  var body: some View {
    PaymentOutcome(book: book, journal: journal, current: current)
    content(journal).id(journal.revision)
  }
}

private struct PaymentOutcome: View {
  let book: SettlementBook
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var version = 0

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if journal.busy { NessieSpinner(settlementCopy("states.pending")) }
      if !journal.problem.isEmpty {
        let key = journal.problem == "committed" ? "committed" : "states." + journal.problem
        let text = journal.problem == "storage" ? draftCopy("states.storage") : settlementCopy(key)
        NessieNotice(text).nessiePageMargin()
        if journal.problem == "committed", let id = journal.recorded {
          NessieButton(settlementCopy("open")) {
            if current() { book.session.open(book.books.entities.path(SettlementAddress.root + "/" + id)) }
          }.nessiePageMargin()
        }
        if !journal.ready {
          NessieButton(settlementCopy("checkAgain")) { version += 1 }.nessiePageMargin()
        }
      }
      if let action = PaymentOperation(rawValue: journal.entry["operation"].text) {
        let command = journal.entry["command"]
        NessieSection(settlementCopy("pendingAttempt")) {
          NessieValueRow(settlementCopy("originalAttempt"), value: action.title)
          PaymentFacts(book: book, action: action, command: command, words: journal.entry["review"], current: current)
          NessieButton(settlementCopy("recover")) { journal.run(book, mode: .check, current: current) }
            .disabled(!journal.ready || journal.busy)
          if journal.canRetry && book.allows(action.rawValue) {
            NessieButton(settlementCopy("retryExact")) { journal.run(book, mode: .retry, current: current) }
              .disabled(!journal.ready || journal.busy)
          }
        }
      }
    }
    .task(id: version) { await journal.restore(book) }
    .onDisappear { journal.retire() }
  }
}
