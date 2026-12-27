import NessieUI
import SwiftUI

private let proposalStates = ["pending": "statusPending", "completed": "statusApproved",
                              "declined": "statusRejected", "cancelled": "statusCancelled", "expired": "statusExpired"]

private struct RefusedDecision {
  let id: String
  let asked: String
  let text: String
}

struct FinanceProposalFeed<Review: View>: View {
  let session: FinanceSession
  let path: String
  let title: String
  let target: String?
  let current: () -> Bool
  let refresh: () -> Void
  let accepts: (ChatValue) -> Bool
  let canApprove: (ChatValue) -> Bool
  let label: (ChatValue) -> String
  let open: (String) -> Void
  var include: (ChatValue) -> Bool = { _ in true }
  var declaration: (ChatValue) -> ChatValue? = { _ in nil }
  var mail = false
  /// The web's sentence for a refusal where this area has its own; without one, the cash words.
  var refusal: ((Int) -> String)?
  @ViewBuilder let review: (ChatValue, @escaping () -> Bool) -> Review
  @State private var busy = false
  @State private var failure: RefusedDecision?

  var body: some View {
    FinanceRead(session: session, load: load) { rows, valid, reload in
      if let row = rows.first, target != nil {
        let allowed = { valid() && current() }
        let status = row["status"].text
        NessieNotice(statusName(status), title: label(row)).nessiePageMargin()
        if status == "pending" {
          let ends = financeCopy("emailTriggerReplies.expires") + " " + financeInstant(row["expiresAt"].text)
          NessieNotice(ends).nessiePageMargin()
        }
        if mail && ["dispatching", "delivery_unknown"].contains(status) {
          NessieButton(deliveryCopy("check"), action: reload).nessiePageMargin()
        }
        // A decision that did take after all needs no words about why it did not.
        if let failure, failure.id == row.id, failure.asked != status {
          NessieNotice(failure.text, tone: .warning).nessiePageMargin()
        }
        review(row, allowed)
        if status == "pending" {
          VStack(alignment: .leading, spacing: NessieSpace.s16) {
            let approve = mail ? deliveryCopy("send") : financeCopy("channels.child.approvalGate.approve")
            NessieButton(approve, variant: .primary, fullWidth: true) {
              decide(row, approve: true, allowed: allowed, reload: reload)
            }.disabled(busy || !canApprove(row))
            NessieButton(financeCopy("emailTriggerReplies.decline"), fullWidth: true) {
              decide(row, approve: false, allowed: allowed, reload: reload)
            }.disabled(busy)
          }.nessiePageMargin()
        }
      } else if !rows.isEmpty {
        NessieSection(title) {
          ForEach(rows, id: \.id) { row in
            NessieListRow(label(row), accessory: .chevron) {
              if valid() && current() { open(row.id) }
            }
          }
        }
      }
    }
  }

  private func statusName(_ state: String) -> String {
    if mail {
      switch state {
      case "dispatching": return deliveryCopy("state.sending")
      case "delivery_unknown": return deliveryCopy("state.unknown")
      case "completed": return deliveryCopy("state.accepted")
      default: break
      }
    }
    return financeCopy("channels.child.approvalGate." + (proposalStates[state] ?? "statusExpired"))
  }

  private func matches(_ row: ChatValue) -> Bool {
    FinanceTeamRead(session: session).selected(row) && UUID(uuidString: row.id) != nil
      && (target == nil || row.id == target) && row["approverId"].text == session.api.userID
      && row["intentHash"].text.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil
      && (proposalStates[row["status"].text] != nil || (mail
        && ["dispatching", "delivery_unknown"].contains(row["status"].text)))
      && workDate(row["expiresAt"].text) != nil && accepts(row)
  }

  private func load() async throws -> [ChatValue] {
    let rows: [ChatValue]
    if let target {
      guard UUID(uuidString: target) != nil else { throw URLError(.badURL) }
      rows = [try await session.scoped("proposals/" + target)]
    } else {
      do {
        let data = try await session.api.get("/api/v1/finance/" + session.booked(path))
        guard case .array(let list) = data else { throw URLError(.badServerResponse) }
        rows = list
      } catch let error as ChatFailure where error.status == 403 { return [] }
    }
    guard rows.allSatisfy(matches), Set(rows.map(\.id)).count == rows.count else { throw URLError(.badServerResponse) }
    if target != nil, !rows.allSatisfy(include) { throw URLError(.badServerResponse) }
    return rows.filter(include)
  }

  private func decide(_ row: ChatValue, approve: Bool, allowed: @escaping () -> Bool, reload: @escaping () -> Void) {
    guard matches(row), row.id == target, allowed(), !busy, row["status"].text == "pending",
      !approve || canApprove(row), let end = workDate(row["expiresAt"].text), Date() < end else { reload(); return }
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do {
        var body: [String: Any] = ["intentHash": row["intentHash"].text,
                                   "decision": approve ? "approved" : "declined"]
        if approve, let input = declaration(row) { body["declaration"] = input.documentJSON }
        let result = try await session.scoped("proposals/" + row.id + "/decision", body: body)
        guard matches(result), result["intentHash"] == row["intentHash"],
          result["status"].text == (approve ? "completed" : "declined") else { throw URLError(.badServerResponse) }
        refresh()
      } catch {
        let asked = approve ? "completed" : "declined"
        failure = RefusedDecision(id: row.id, asked: asked, text: proposalRefusal(error, refusal))
        reload()
      }
    }
  }
}

/// Why a decision was refused, in the web's words. An answer that never came, or that the server
/// could not finish, leaves the outcome unknown, and only that says so.
private func proposalRefusal(_ error: Error, _ words: ((Int) -> String)?) -> String {
  guard let status = (error as? ChatFailure)?.status, (400..<500).contains(status), status != 408 else {
    return financeCopy("employee.uncertain")
  }
  if let words { return words(status) }
  let key = cashFailure(error)
  return financeCopy(key == "employee.uncertain" ? "cash.unavailable" : key)
}

struct LedgerProposals: View {
  let scope: LedgerScope
  private let labels = ["setup": "createBooks", "account": "addAccount", "post": "post",
                        "reverse": "reverseJournal", "close": "closePeriod"]

  var body: some View {
    FinanceProposalFeed(session: scope.session, path: "general-ledger/proposals", title: ledgerCopy("proposals"),
                        target: scope.params["proposal"], current: scope.current, refresh: scope.refresh,
                        accepts: matches, canApprove: permitted, label: label, open: open, review: detail)
  }

  private func open(_ id: String) { scope.open("", params: ["proposal": id]) }

  private func matches(_ row: ChatValue) -> Bool {
    let review = row["review"]
    let command = review["command"]
    let action = command["action"].text
    guard labels[action] != nil, row["operation"].text == "finance.general_ledger." + action,
      review["book"] == .null || review["book"].id == scope.book.id,
      case .array(let lines) = review["lines"], action != "post" || lines.count == command["lines"].items.count,
      action != "close" || review["closeCoverage"] != .null else { return false }
    if row["status"].text != "completed" { return row["receipt"] == .null }
    let receipt = row["receipt"]
    return receipt["key"].text == row.id && UUID(uuidString: receipt.id) != nil
      && LedgerAddress.sequence(receipt["sequence"].text)
  }

  private func permitted(_ row: ChatValue) -> Bool {
    row["review"]["command"]["action"].text == "close" ? scope.data["canClose"].yes : scope.write
  }

  private func label(_ row: ChatValue) -> String {
    let command = row["review"]["command"]
    let title = ledgerCopy(labels[command["action"].text] ?? "title")
    return [title, command["memo"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  @ViewBuilder private func detail(_ row: ChatValue, valid: @escaping () -> Bool) -> some View {
    let review = row["review"]
    let command = review["command"]
    let action = command["action"].text
    let source = command["source"]
    let references = source == .null ? [] : [source["primary"]] + source["aliases"].items
    NessieSection {
      if action == "setup" {
        NessieValueRow(ledgerCopy("currency"), value: command["currency"].text)
        NessieValueRow(ledgerCopy("opensOn"), value: command["opensOn"].text)
      }
      if action == "account" {
        NessieValueRow(ledgerCopy("account"), value: ledgerName(command))
        NessieValueRow(ledgerCopy("accountKind"), value: ledgerCopy(command["kind"].text))
      }
      if action == "post" {
        NessieValueRow(ledgerCopy("journalKind"), value: ledgerCopy(command["kind"].text))
      }
      if command["date"] != .null {
        NessieValueRow(ledgerCopy("effectiveDate"), value: command["date"].text)
        NessieValueRow(ledgerCopy("memo"), value: command["memo"].text)
      }
      if review["book"] != .null {
        NessieValueRow(ledgerCopy("sequence"), value: review["book"]["throughSequence"].text)
      }
      if source["distinctReason"] != .null {
        NessieValueRow(ledgerCopy("reason"), value: source["distinctReason"].text)
      }
      if source["priorPeriod"] != .null {
        NessieValueRow(ledgerCopy("sourceDate"), value: source["priorPeriod"]["sourceDate"].text)
        NessieValueRow(ledgerCopy("priorPeriodReason"), value: source["priorPeriod"]["reason"].text)
      }
    }
    if review["closeCoverage"] != .null {
      NessieNotice(ledgerCoverage(review["closeCoverage"])).nessiePageMargin()
    }
    LedgerLines(lines: review["lines"].items, money: review["book"], sources: references)
    if row["receipt"] != .null {
      NessieButton(ledgerCopy("viewPosting")) {
        if valid() { saved(action, receipt: row["receipt"]) }
      }.nessiePageMargin()
    }
  }

  private func saved(_ action: String, receipt: ChatValue) {
    let fields = ["throughSequence": receipt["sequence"].text]
    switch action {
    case "setup": scope.open("")
    case "account", "close": scope.open("/history", params: fields)
    default: scope.journal(receipt.id, params: fields)
    }
  }
}
