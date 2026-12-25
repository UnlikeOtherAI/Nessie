import NessieUI
import SwiftUI

struct DebtProposals: View {
  let read: IssuedRead
  let value: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  private var kind: String { read.route.kind }
  private var session: FinanceSession { read.session }
  private var target: String? { session.route.params["debtProposal"]?.lowercased() }
  private var owner: InvoiceDisputes { InvoiceDisputes(read: read, invoice: value, firstDay: value["issueDate"].text) }
  private var path: String {
    financePath("native/debt-adjustments/proposals", [
      "ledgerId": read.books.ledger, "documentKind": kind, "documentId": value.id
    ])
  }

  var body: some View {
    let title = financeCopy("channels.child.approvalGate.needsApproval")
    FinanceProposalFeed(session: session, path: path, title: title, target: target,
                        current: current, refresh: refresh, accepts: accepts, canApprove: canApprove,
                        label: label, open: open, refusal: { status in
                          status == 409 ? disputeCopy("changed") : documentCopy("states.unavailable")
                        }, review: { row, _ in
      let review = row["review"]
      NessieSection(value["number"].text) {
        NessieValueRow(documentCopy("documentDate"), value: financeDate(value["issueDate"].text))
        let name = value.atField("content.billTo.commercial.legalName.value").text
        NessieValueRow(documentCopy("customer"), value: name.isEmpty ? documentCopy("missingName") : name)
        NessieValueRow(disputeCopy("reason"), value: review["reason"].text)
        if review["action"].text == "association.remap" {
          let revision = review["previous"]["revision"].count
          NessieNotice(commercialCopy("immutableCommercial"))
          customer(review["previous"]["client"], version: revision)
          customer(review["target"], version: revision + 1)
        } else { dispute(review) }
      }
    })
  }

  private func open(_ id: String) {
    let path = financePath(read.route.root + "/" + value.id, ["debtProposal": id])
    if current() { session.open(read.books.entities.path(path)) }
  }

  private func label(_ row: ChatValue) -> String {
    switch row["review"]["action"].text {
    case "dispute.record": return disputeCopy("record")
    case "dispute.resolve": return disputeCopy("resolve")
    default: return documentCopy("filters.reviewed_association")
    }
  }

  private func canApprove(_ row: ChatValue) -> Bool {
    read.books.allows("invoice", row["review"]["action"].text == "association.remap" ? "assign" : "edit")
  }

  private func accepts(_ row: ChatValue) -> Bool {
    let review = row["review"]
    let action = review["action"].text
    let document = review["document"]
    let receipt = row["receipt"]
    let operation = "finance.native." + action + (action == "association.remap" && kind == "credit" ? "_credit" : "")
    guard row["operation"].text == operation, review["ledgerId"].text == read.books.ledger,
      document.id == value.id, document["kind"].text == kind, document["evidenceHash"] == value["evidenceHash"],
      document["debtor"] == value["economicDebtor"], document["number"] == value["number"],
      document["issueDate"] == value["issueDate"], !review["reason"].text.isEmpty,
      UUID(uuidString: row["key"].text) != nil, (row["status"].text == "completed") == (receipt != .null),
      receipt == .null || (receipt["action"].text == action && receipt["key"] == row["key"]
        && receipt["ledgerId"] == review["ledgerId"]) else { return false }
    if action == "association.remap" {
      let revision = review["previous"]["revision"].count
      return review["meaning"].text == "reviewed_linkage_only" && review["previous"]["documentId"].text == value.id
        && (1...2_147_483_647).contains(revision) && valid(review["previous"]["client"]) && valid(review["target"])
    }
    return validDispute(review, receipt: receipt)
  }

  private func valid(_ client: ChatValue) -> Bool {
    let fields = client.documentFields.mapValues(\.text)
    return fields.count == 6 && FinanceTeamRead(session: session).selected(client)
      && CustomerAddress(reference: fields) != nil
  }

  private func validDispute(_ review: ChatValue, receipt: ChatValue) -> Bool {
    let resolve = review["action"].text == "dispute.resolve"
    let original = review["original"]
    let result = review[resolve ? "resolutionId" : "disputeId"]
    guard kind == "invoice", resolve || review["action"].text == "dispute.record",
      UUID(uuidString: result.text) != nil, receipt == .null || receipt["resultId"] == result,
      LedgerAddress.day(review["effectiveDate"].text), !review["evidence"]["reference"].text.isEmpty,
      FinanceCommitment.sequence(review["throughSequence"].text),
      !resolve || (original.id == review["disputeId"].text && original["invoiceId"].text == value.id
        && original["ledgerId"] == review["ledgerId"] && original["invoiceEvidenceHash"] == value["evidenceHash"])
    else { return false }
    let parts = (resolve ? original : review)["components"].items
    let originals = owner.parts()
    return (1...1000).contains(parts.count) && parts.allSatisfy { part in
      guard let match = originals.first(where: { matches($0, part) }),
        let amount = try? FinanceTeamRead(session: session).amount(part["money"], owner.currency) else { return false }
      return amount > 0 && amount <= match.maximum
    }
  }

  private func matches(_ original: DisputePart, _ part: ChatValue) -> Bool {
    ["lineId", "kind", "componentId"].allSatisfy { original.spec[$0] == part[$0] }
  }

  @ViewBuilder private func customer(_ row: ChatValue, version: Int) -> some View {
    let label = financeCopy("commsOutbox.history.version", ["version": String(version)])
    DraftCustomer(session: session, link: CustomerLink(reference: row.documentFields.mapValues(\.text))) { client, _ in
      NessieValueRow(label, value: client.name.isEmpty ? financeCopy("live.unnamedClient") : client.name)
    }
  }

  @ViewBuilder private func dispute(_ review: ChatValue) -> some View {
    let resolve = review["action"].text == "dispute.resolve"
    if resolve { NessieNotice(disputeCopy("resolveReason", ["reason": review["original"]["reason"].text])) }
    NessieValueRow(disputeCopy("date"), value: financeDate(review["effectiveDate"].text))
    NessieValueRow(disputeCopy("reference"), value: review["evidence"]["reference"].text)
    let parts = (resolve ? review["original"] : review)["components"].items
    let originals = owner.parts()
    ForEach(parts.indices, id: \.self) { index in
      let part = parts[index]
      if let match = originals.first(where: { matches($0, part) }) {
        NessieValueRow(match.label, value: financeAmount(part["money"]))
      }
    }
  }
}
