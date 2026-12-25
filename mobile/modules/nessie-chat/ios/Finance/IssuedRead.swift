import Foundation

func financeRecorded(_ event: ChatValue, point: ChatValue) -> Bool {
  guard let sequence = UInt64(event["sequence"].text), let cutoff = UInt64(point["throughSequence"].text)
  else { return false }
  return event["ledgerId"] == point["ledgerId"] && sequence > 0 && sequence <= cutoff
    && workDate(event["knownAt"].text) != nil && workDate(event["effectiveAt"].text) != nil
    && event["knownAt"].text <= point["knownThrough"].text
    && event["effectiveAt"].text <= point["effectiveThrough"].text
}

struct IssuedRead {
  let session: FinanceSession
  let books: FinanceBooks
  let route: IssuedAddress
  private var scope: FinanceTeamRead { FinanceTeamRead(session: session) }
  private var base: String { "/api/v1/finance/native/" }
  private var root: String { base + route.kind + "s/" }
  private var requested: [String: String] { route.bounds.merging(["ledgerId": books.ledger]) { _, new in new } }

  func inScope(_ point: ChatValue) -> Bool {
    scope.selected(point) && requested.allSatisfy { point[$0.key].text == $0.value }
      && IssuedAddress.boundaryKeys.allSatisfy { IssuedAddress.valid($0, point[$0].text) }
  }

  private func valid(_ value: ChatValue) -> Bool {
    let authority = value["authority"]
    let debtor = value["economicDebtor"]
    let client = value["association"]["client"]
    return value["kind"].text == route.kind && UUID(uuidString: value.id) != nil
      && scope.validLedger(authority["ledger"], books.ledger) && scope.selected(authority["issuer"])
      && authority["issuer"] == value["issuerConfiguration"]["reference"] && scope.selected(debtor)
      && value.atField("content.billTo.reference") == debtor && scope.selected(client)
      && value["association"]["documentId"].text == value.id && !value["number"].text.isEmpty
      && LedgerAddress.day(value["issueDate"].text) && value.atField("content.issueDate.value") == value["issueDate"]
      && value.atField("content.currency.value") == value["calculation"]["currency"]
      && financeScales[value["calculation"]["currency"].text] != nil
      && UUID(uuidString: value["operationId"].text) != nil && value["evidenceHash"].text.count == 64
      && (route.kind == "invoice" || UUID(uuidString: value["originalInvoiceId"].text) != nil)
  }

  func inventory(size: Int, economicDebtor: Bool = false) async throws -> ChatValue {
    var filter = ChatValue.null
    if let client = route.client {
      let value = ChatValue.reference(client)
      guard scope.selected(value) else { throw DraftStateError("invalidRoute") }
      let basis = economicDebtor ? "economic_debtor" : "reviewed_association"
      filter = .object(["basis": .string(basis), "client": value])
    }
    var query: [String: Any] = ["snapshot": requested, "filter": filter.documentJSON, "limit": size]
    if !route.cursor.cursor.isEmpty { query["cursor"] = route.cursor.cursor }
    let data = try await scope.read(root + "query", query)
    let point = data["snapshot"]
    let page = data["page"]
    let next = data["nextCursor"]
    guard inScope(point), scope.completeCoverage(data["coverage"], point),
      data["labels"].text == "historical_document_evidence", data.documentFields["filter"] == filter,
      data["sourceIdentity"].text.count == 64, page["throughSequence"] == point["throughSequence"],
      case .array(let rows) = page["documents"], rows.count <= size, Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ row in
        let debtor = economicDebtor ? row["economicDebtor"] : row["association"]["client"]
        return valid(row) && (filter == .null || debtor == filter["client"])
      }),
      next == .null ? (page["coverage"].text == "exhausted" && page["nextAfterId"] == .null)
        : (page["coverage"].text == "page" && UUID(uuidString: page["nextAfterId"].text) != nil
            && DocumentCursor.valid(next.text) && !route.cursor.stack.contains(next.text))
    else { throw DraftStateError("history") }
    return data
  }

  func detail(_ id: String) async throws -> ChatValue {
    let data = try await scope.read(financePath(root + id, requested), nil)
    let point = data["coverage"]["point"]
    let record = data["document"]
    let value = record["value"]
    let event = record["event"]
    guard inScope(point), scope.completeCoverage(data["coverage"], point),
      data["labels"].text == "historical_document_evidence", value.id == id, valid(value),
      event["entityId"].text == id, event["operationId"] == value["operationId"],
      event["kind"].text == route.kind + ".issue", financeRecorded(event, point: point),
      financeRecorded(record["associationEvent"], point: point),
      record["dueDate"] == value.atField("content.dueDate.value")
    else { throw DraftStateError("history") }
    return data
  }

  func amounts(_ value: ChatValue, point: ChatValue) async throws -> ChatValue {
    let snapshot = scope.snapshot(point)
    let invoice = route.kind == "invoice"
    let data: ChatValue
    let keys: [String]
    if invoice {
      data = try await scope.read(financePath(root + value.id + "/balance", snapshot), nil)
      let invoice = data["document"]["value"]
      let event = data["document"]["event"]
      guard data["balance"]["invoiceId"].text == value.id, data["balance"]["basis"].text == "complete_native_ledger",
        invoice["economicDebtor"] == value["economicDebtor"], invoice["authority"] == value["authority"],
        invoice["calculation"] == value["calculation"], event["operationId"] == invoice["operationId"],
        financeRecorded(event, point: point), case .array(let rows) = data["allocations"],
        rows.allSatisfy({ $0["value"]["invoiceId"].text == value.id })
      else { throw DraftStateError("history") }
      keys = ["gross", "activePayments", "activeCredits", "outstanding"]
    } else {
      let source = ["kind": "credit", "creditId": value.id]
      data = try await scope.read(base + "allocations/query", ["snapshot": snapshot, "source": source])
      guard data["capacity"]["source"] == .reference(source) else { throw DraftStateError("history") }
      keys = ["original", "activeAllocated", "recordedRefunds", "available"]
    }
    let record = data[invoice ? "document" : "record"]["value"]
    let result = data[invoice ? "balance" : "capacity"]
    let currency = value["calculation"]["currency"].text
    let amounts = try keys.map { try scope.amount(result[$0], currency) }
    guard scope.completeCoverage(data["coverage"], point), record.id == value.id, record["kind"] == value["kind"],
      record["evidenceHash"] == value["evidenceHash"], result["throughSequence"] == point["throughSequence"],
      amounts[0] == Decimal(string: value["calculation"]["grossAmount"].text),
      amounts[0] == amounts[1] + amounts[2] + amounts[3] else { throw DraftStateError("history") }
    return result
  }

  func receipt(_ value: ChatValue, point: ChatValue) async throws -> Bool {
    let id = value["operationId"].text
    let path = financePath(base + "operation-ids/" + id, scope.snapshot(point))
    let data = try await scope.read(path, nil)
    let receipt = data["receipt"]
    guard point == data["snapshot"] else { throw DraftStateError("history") }
    if receipt == .null && data["absence"].text == "no_committed_receipt_in_snapshot" { return false }
    guard data["absence"] == .null, receipt.id == id, receipt["outcome"].text == "committed",
      receipt["resultId"].text == value.id, receipt["action"].text == route.kind + ".issue",
      financeRecorded(receipt, point: point) else { throw DraftStateError("history") }
    return true
  }
}
