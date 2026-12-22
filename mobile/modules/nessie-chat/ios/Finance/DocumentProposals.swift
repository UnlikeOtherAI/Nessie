import NessieUI
import SwiftUI

struct CommercialDoorway: View {
  let source: CommercialSource
  let current: () -> Bool
  let refresh: () -> Void

  var body: some View {
    if source.books.allows(source.kind) {
      DocumentProposals(session: source.session, books: source.books, kind: source.kind, subject: source.record.id,
                        current: current, refresh: refresh)
      NessieButton(commercialCopy("preparation.inventory")) {
        if current() { source.session.open(source.books.entities.path(source.origin)) }
      }.nessiePageMargin()
    }
    if source.books.allows(source.kind, "create") && source.session.route.params["proposal"] == nil {
      CommercialReview(source: source, current: current)
    }
  }
}

struct DocumentProposals: View {
  let session: FinanceSession
  let books: FinanceBooks
  let kind: String
  let subject: String
  let current: () -> Bool
  let refresh: () -> Void
  var eligible: [ChatValue]?
  private var issuing: Bool { eligible != nil }
  private var title: String { commercialCopy(issuing ? "preparation.finalize" : "preparation.prepare") }
  private var operation: String { "finance.native." + kind + (issuing ? ".issue" : ".prepare") }

  var body: some View {
    let query = ["stage": kind + (issuing ? "Issue" : "Prepare"), "subjectId": subject]
    let target = session.route.params["proposal"]?.lowercased()
    FinanceProposalFeed(session: session, path: financePath("native/document-proposals", query), title: title,
                        target: target, current: current, refresh: refresh, accepts: accepts, canApprove: canApprove,
                        label: { row in
      let totals = row["review"]["calculation"]
      return title + " · " + financeAmount(totals, amount: totals["grossAmount"].text)
    }, open: { id in
      session.open(books.entities.path(financePath(session.route.path, ["proposal": id])))
    }, review: { row, valid in
      let review = row["review"]
      NessieSection(title) {
        if !review["documentNumber"].text.isEmpty {
          NessieValueRow(commercialCopy("preparation.number"), value: review["documentNumber"].text)
        }
        NessieValueRow(commercialCopy("fields.issueDate"), value: financeDate(review["issueDate"].text))
        DocumentAmounts(calculation: review["calculation"])
        if !review["reason"].text.isEmpty {
          NessieValueRow(commercialCopy("fields.reason"), value: review["reason"].text)
        }
        if row["status"].text == "pending", let end = workDate(row["expiresAt"].text) {
          NessieValueRow(financeCopy("emailTriggerReplies.expires"), value: end.formatted())
        } else if row["status"].text == "completed", UUID(uuidString: row["receipt"]["resultId"].text) != nil {
          NessieButton(commercialCopy(issuing ? "preparation.openIssued" : "preparation.resume")) {
            let path = "/finance/live/" + kind + "s/" + (issuing ? "" : "preparations/")
            if valid() { session.open(books.entities.path(path + row["receipt"]["resultId"].text)) }
          }
        }
      }
    })
  }

  private func accepts(_ row: ChatValue) -> Bool {
    let review = row["review"]
    return row["operation"].text == operation && review["ledgerId"].text == books.ledger
      && review["subjectId"].text == subject && review["kind"].text == kind
      && LedgerAddress.day(review["issueDate"].text) && review["calculation"] != .null
  }

  private func canApprove(_ row: ChatValue) -> Bool {
    guard books.allows(kind, "create") else { return false }
    let artifact = row["review"]["artifact"]
    return eligible?.contains {
      artifact != .null && $0["artifactId"].text == artifact.id && $0["documentVersion"] == artifact["version"]
        && $0["sha256"] == artifact["sha256"]
    } ?? true
  }
}
