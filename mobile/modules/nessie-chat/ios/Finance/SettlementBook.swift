import Foundation

struct SettlementBook {
  static let actions = ["settlement.record", "allocation.create", "allocation.reverse", "refund.record"]
  let session: FinanceSession
  let books: FinanceBooks
  let issuer: ChatValue
  let admitted: Set<String>
  var ledger: String { books.ledger }
  var scope: FinanceTeamRead { FinanceTeamRead(session: session) }
  var stamp: String {
    let version = String(issuer["configurationVersion"].count)
    return ([ledger, issuer["issuerId"].text, version] + admitted.sorted()).joined(separator: "/")
  }

  static func read(_ session: FinanceSession, books: FinanceBooks) async throws -> Self {
    let scope = FinanceTeamRead(session: session)
    let path = books.entities.path("native/settlements/capabilities")
    let mayRecord = books.allows("issuer") && books.allows("settlement", "create")
    async let capsRead: Set<String> = {
      do {
        let data = try await session.scoped(path)
        guard data["ledgerId"].text == books.ledger, case .array(let rows) = data["actions"],
          rows.count <= actions.count && rows.allSatisfy({ actions.contains($0.text) })
        else { throw DraftStateError("authority") }
        return Set(rows.map(\.text))
      } catch let failure as ChatFailure where failure.status == 404 {
        return []
      }
    }()
    async let issuerRead: Result<ChatValue, Error>? = mayRecord ? {
      let issuerPath = financePath("/api/v1/finance/native/issuer", ["ledgerId": books.ledger])
      do { return .success(try await scope.read(books.entities.path(issuerPath), nil)) }
      catch { return .failure(error) }
    }() : nil
    let allowed = try await capsRead
    var issuer = ChatValue.null
    if books.allows("issuer") && allowed.contains("settlement.record") {
      let data: ChatValue
      if let prefetched = await issuerRead {
        data = try prefetched.get()
      } else {
        let issuerPath = financePath("/api/v1/finance/native/issuer", ["ledgerId": books.ledger])
        data = try await scope.read(books.entities.path(issuerPath), nil)
      }
      issuer = data["configuration"]["reference"]
      guard data == .null || (scope.selected(issuer) && UUID(uuidString: issuer["issuerId"].text) != nil
        && issuer["configurationVersion"].count >= 1) else { throw DraftStateError("authority") }
    }
    return Self(session: session, books: books, issuer: issuer, admitted: allowed)
  }

  func allows(_ action: String) -> Bool {
    admitted.contains(action) && (action != "settlement.record" || issuer != .null)
  }

  func selected(_ point: ChatValue, bounds: [String: String]) -> Bool {
    scope.selected(point) && point["ledgerId"].text == ledger
      && IssuedAddress.boundaryKeys.allSatisfy { IssuedAddress.valid($0, point[$0].text) }
      && bounds.allSatisfy { point[$0.key].text == $0.value }
  }

  func client(_ value: ChatValue) -> CustomerLink? {
    let fields = value.documentFields.mapValues(\.text)
    guard scope.selected(value), fields.count == 6, CustomerAddress(reference: fields) != nil else { return nil }
    return CustomerLink(reference: fields)
  }

  func recorded(_ row: ChatValue, point: ChatValue, action: String) -> Bool {
    let event = row["event"]
    let value = row["value"]
    return financeRecorded(event, point: point) && event["kind"].text == action
      && UUID(uuidString: value.id) != nil && UUID(uuidString: event["operationId"].text) != nil
      && value["operationId"] == event["operationId"]
  }

  func withinBooks(_ value: ChatValue) -> Bool {
    let authority = value["authority"]
    return scope.validLedger(authority["ledger"], ledger) && scope.selected(authority["issuer"])
      && UUID(uuidString: authority["issuer"]["issuerId"].text) != nil && client(value["economicDebtor"]) != nil
  }

  func validPayment(_ row: ChatValue, point: ChatValue) -> Bool {
    let value = row["value"]
    let payer = value["payer"]
    let money = value["money"]
    return recorded(row, point: point, action: "settlement.record") && withinBooks(value)
      && LedgerAddress.day(value["receivedDate"].text) && !payer["description"].text.isEmpty
      && (payer["reference"] == .null || client(payer["reference"]) != nil)
      && !value["evidence"]["reference"].text.isEmpty
      && ((try? scope.amount(money, money["currency"].text)) ?? 0) > 0
  }

  private func validCoverage(_ data: ChatValue, _ bounds: [String: String]) -> Bool {
    let coverage = data["coverage"]
    return selected(data["snapshot"], bounds: bounds) && data["snapshot"] == coverage["point"]
      && coverage["settlements"].text == "complete" && coverage["basis"].text == "native_recorded_only"
      && coverage["externalBooks"].text == "not_assessed" && data["evidenceMeaning"].text == "recorded_observation"
      && data["bankExecution"].text == "not_performed"
  }

  func inventory(_ route: SettlementAddress) async throws -> ChatValue {
    let filter: ChatValue
    if let reference = route.client {
      guard scope.selected(.reference(reference)) else { throw DraftStateError("authority") }
      filter = .object(["basis": .string("economic_debtor"), "client": .reference(reference)])
    } else { filter = .null }
    var snapshot = route.bounds
    snapshot["ledgerId"] = ledger
    var query: [String: Any] = ["snapshot": snapshot, "filter": filter.documentJSON, "limit": 25]
    if let cursor = route.trail.last { query["cursor"] = cursor }
    let data = try await scope.read("/api/v1/finance/native/settlements/query", query)
    let point = data["snapshot"]
    let next = data["nextCursor"]
    guard validCoverage(data, route.bounds), data["sourceIdentity"].text.count == 64,
      data.documentFields["filter"] == filter, case .array(let rows) = data["settlements"], rows.count <= 25,
      Set(rows.map { $0["value"].id }).count == rows.count, rows.allSatisfy({ row in
        validPayment(row, point: point) && (filter == .null || row["value"]["economicDebtor"] == filter["client"])
      }), next == .null ? data["pageCoverage"].text == "exhausted"
        : (data["pageCoverage"].text == "page" && (1...4096).contains(next.text.utf16.count)
           && !route.trail.contains(next.text)) else { throw DraftStateError("unavailable") }
    return data
  }

  func receipt(_ id: String) async throws -> ChatValue {
    let path = financePath("/api/v1/finance/native/settlements/" + id, ["ledgerId": ledger])
    let data = try await scope.read(path, nil)
    let row = data["settlement"]
    guard validCoverage(data, [:]), validPayment(row, point: data["snapshot"]), row["value"].id == id
    else { throw DraftStateError("source") }
    return row["value"]
  }
}

struct PaymentSource {
  let book: SettlementBook
  let id: String
  var credit: ChatValue = .null
  var kind: String { credit == .null ? "settlement" : "credit" }
  var reference: [String: String] { ["kind": kind, kind + "Id": id] }

  func capacity(_ bounds: [String: String] = [:]) async throws -> ChatValue {
    var snapshot = bounds
    snapshot["ledgerId"] = book.ledger
    let data = try await book.scope.read("/api/v1/finance/native/allocations/query",
                                         ["snapshot": snapshot, "source": reference])
    let point = data["coverage"]["point"]
    let record = data["record"]
    let value = record["value"]
    let anchor = data["compatibility"]
    let authority = anchor["authority"]
    let capacity = data["capacity"]
    guard book.selected(point, bounds: bounds), book.scope.completeCoverage(data["coverage"], point),
      value.id == id, validSource(record, point: point), capacity["source"] == .reference(reference),
      capacity["throughSequence"] == point["throughSequence"], anchor["basis"].text == "immutable_economic_anchors",
      anchor["economicDebtor"] == value["economicDebtor"], book.scope.validLedger(authority["ledger"], book.ledger),
      authority["issuer"] == value["authority"]["issuer"], capacity["original"]["currency"] == anchor["currency"]
    else { throw DraftStateError("source") }
    let currency = anchor["currency"].text
    let money = credit == .null ? value["money"] : credit["calculation"]
    let amount = money[credit == .null ? "amount" : "grossAmount"]
    let original = try book.scope.amount(capacity["original"], currency)
    let allocated = try book.scope.amount(capacity["activeAllocated"], currency)
    let refunds = try book.scope.amount(capacity["recordedRefunds"], currency)
    let remaining = try book.scope.amount(capacity["available"], currency)
    guard money["currency"].text == currency, amount == capacity["original"]["amount"],
      original == allocated + refunds + remaining,
      try total(data["allocations"], action: "allocation.create", currency: currency, point: point) == allocated,
      try total(data["refunds"], action: "refund.record", currency: currency, point: point) == refunds
    else { throw DraftStateError("historical") }
    return data
  }

  private func validSource(_ record: ChatValue, point: ChatValue) -> Bool {
    let value = record["value"]
    if credit == .null { return value["kind"] == .null && book.validPayment(record, point: point) }
    return book.recorded(record, point: point, action: "credit.issue") && book.withinBooks(value)
      && value["kind"].text == "credit" && value["evidenceHash"] == credit["evidenceHash"]
      && value["economicDebtor"] == credit["economicDebtor"] && value["authority"] == credit["authority"]
  }

  private func total(_ items: ChatValue, action: String, currency: String, point: ChatValue) throws -> Decimal {
    guard case .array(let rows) = items, Set(rows.map { $0["value"].id }).count == rows.count
    else { throw DraftStateError("historical") }
    var sum = Decimal.zero
    for row in rows {
      let value = row["value"]
      let amount = try book.scope.amount(value["money"], currency)
      guard amount > 0, book.recorded(row, point: point, action: action), value["ledgerId"].text == book.ledger,
        value["source"] == .reference(reference) else { throw DraftStateError("historical") }
      if action == "refund.record" {
        guard LedgerAddress.day(value["refundedDate"].text), !value["evidence"]["reference"].text.isEmpty
        else { throw DraftStateError("historical") }
      } else {
        guard LedgerAddress.day(value["effectiveDate"].text), UUID(uuidString: value["invoiceId"].text) != nil
        else { throw DraftStateError("historical") }
        if value["disputedAmount"] != .null, try book.scope.amount(value["disputedAmount"], currency) > amount {
          throw DraftStateError("historical")
        }
        if row["reversal"] != .null {
          let removal = row["reversal"]
          guard book.recorded(removal, point: point, action: "allocation.reverse"),
            removal["value"]["allocationId"].text == value.id,
            LedgerAddress.day(removal["value"]["effectiveDate"].text),
            let earlier = UInt64(row["event"]["sequence"].text), let later = UInt64(removal["event"]["sequence"].text),
            later > earlier else { throw DraftStateError("historical") }
          continue
        }
      }
      sum += amount
    }
    return sum
  }
}
