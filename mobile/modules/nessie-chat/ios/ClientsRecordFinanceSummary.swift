import Foundation

struct ClientsFinanceBalance {
  var outstanding: Decimal = 0
  var payments: Decimal = 0
  var credits: Decimal = 0
}

struct ClientsFinanceSummary {
  let point: ChatValue
  let balances: [String: ClientsFinanceBalance]
  let net: [String: Decimal]?
  let schedule: [ClientsFinanceScheduleGroup]?
}

struct ClientsFinanceInventory {
  let point: ChatValue
  let records: [String: ChatValue]
}

protocol FinanceSummarySource {
  func read(_ path: String, _ body: [String: Any]?) async throws -> ChatValue
  func selected(_ value: ChatValue) -> Bool
  func check() throws
}

extension ClientsFinanceRead: FinanceSummarySource {}

extension FinanceSummarySource {
  func snapshot(_ point: ChatValue) -> [String: String] {
    Dictionary(uniqueKeysWithValues: ["ledgerId", "throughSequence", "knownThrough", "effectiveThrough"]
      .map { ($0, point[$0].text) })
  }

  func validLedger(_ ledger: ChatValue, _ id: String) -> Bool {
    ledger["kind"].text == "native" && ledger["ledgerId"].text == id && selected(ledger)
  }

  func completeCoverage(_ coverage: ChatValue, _ point: ChatValue) -> Bool {
    coverage["point"] == point && coverage["basis"].text == "native_recorded_only"
      && coverage["externalBooks"].text == "not_assessed"
      && ["principal", "associations", "payments", "credits", "refunds"].allSatisfy { coverage[$0].text == "complete" }
  }

  func inventory(_ kind: String, client: ClientsFinanceClient?, ledgerId: String, basis: String,
    at fixedPoint: ChatValue? = nil) async throws -> ClientsFinanceInventory {
    let settlement = kind == "settlement"
    let filter: Any
    if let client { filter = ["basis": basis, "client": client.reference] as [String: Any] } else { filter = NSNull() }
    let reference = client.map { ChatValue.object($0.reference.mapValues(ChatValue.string)) }
    let expected = reference.map { ChatValue.object(["basis": .string(basis), "client": $0]) } ?? .null
    var records = [String: ChatValue]()
    var cursor: String?
    var cursors = Set<String>()
    var point = fixedPoint
    var identity: String?
    for _ in 0..<10 {
      var query: [String: Any] = ["snapshot": point.map(snapshot) ?? ["ledgerId": ledgerId], "filter": filter, "limit": 100]
      if let cursor { query["cursor"] = cursor }
      let response = try await read("/api/v1/finance/native/" + kind + "s/query", query)
      let received = response["snapshot"]
      let coverage = response["coverage"]
      let source = response["sourceIdentity"].text
      guard selected(received), received["ledgerId"].text == ledgerId,
        received["throughSequence"].text.range(of: #"\A(?:0|[1-9][0-9]{0,29})\z"#, options: .regularExpression) != nil,
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(received["knownThrough"].text)) != nil,
        received["knownThrough"] == received["effectiveThrough"], point == nil || received == point,
        coverage["point"] == received, source.count == 64, identity == nil || source == identity,
        case .object(let fields) = response, fields["filter"] == expected
      else { throw ClientsFinanceProblem.changed }
      point = received
      identity = source
      let page = response["page"]
      let rawRecords = settlement ? response["settlements"] : page["documents"]
      guard case .array(let rows) = rawRecords, rows.count <= 100,
        settlement ? coverage["settlements"].text == "complete" :
          (completeCoverage(coverage, received) && page["throughSequence"] == received["throughSequence"])
      else { throw ClientsFinanceProblem.unavailable }

      for row in rows {
        let value = settlement ? row["value"] : row
        guard UUID(uuidString: value.id) != nil, records[value.id] == nil,
          settlement || value["kind"].text == kind, validLedger(value["authority"]["ledger"], ledgerId),
          reference == nil || (basis == "economic_debtor" ? value["economicDebtor"] : value["association"]["client"]) == reference
        else { throw ClientsFinanceProblem.changed }
        records[value.id] = value
      }
      let state = settlement ? response["pageCoverage"].text : page["coverage"].text
      if state == "exhausted" {
        guard case .object(let envelope) = response, envelope["nextCursor"] == ChatValue.null,
          settlement || page["nextAfterId"] == .null else { throw ClientsFinanceProblem.unavailable }
        return ClientsFinanceInventory(point: received, records: records)
      }
      let next = response["nextCursor"].text
      guard state == "page", rows.count == 100, !next.isEmpty, cursors.insert(next).inserted,
        settlement || page["nextAfterId"].text == rows.last?.id else { throw ClientsFinanceProblem.unavailable }
      cursor = next
    }
    throw ClientsFinanceProblem.tooMany
  }

  // At most 1,000 records of 18 integer digits and 3 fractional digits fit exactly in Decimal.
  static var scales: [String: Int] { ["USD": 2, "EUR": 2, "GBP": 2, "CZK": 2, "JPY": 0, "KWD": 3] }
  func amount(_ money: ChatValue, _ currency: String) throws -> Decimal {
    let value = money["amount"].text
    guard let scale = Self.scales[currency], money["currency"].text == currency,
      value.range(of: #"\A(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,3})?\z"#, options: .regularExpression) != nil,
      (value.split(separator: ".").dropFirst().first?.count ?? 0) <= scale,
      let result = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX"))
    else { throw ClientsFinanceProblem.unavailable }
    return result
  }

  func summary(_ client: ClientsFinanceClient?, ledgerId: String, canSchedule: Bool) async throws -> ClientsFinanceSummary {
    let invoices = try await inventory("invoice", client: client, ledgerId: ledgerId, basis: "reviewed_association")
    let point = invoices.point
    var totals = [String: ClientsFinanceBalance]()
    for (id, invoice) in invoices.records {
      let path = ClientsFinanceRead.query("/api/v1/finance/native/invoices/" + id + "/balance", snapshot(point))
      let read = try await self.read(path, nil)
      let balance = read["balance"]
      let currency = invoice["calculation"]["currency"].text
      guard completeCoverage(read["coverage"], point), read["document"]["value"] == invoice,
        balance["basis"].text == "complete_native_ledger", balance["invoiceId"].text == id,
        balance["throughSequence"] == point["throughSequence"],
        balance["gross"]["amount"] == invoice["calculation"]["grossAmount"]
      else { throw ClientsFinanceProblem.changed }
      let outstanding = try amount(balance["outstanding"], currency)
      let payments = try amount(balance["activePayments"], currency)
      let credits = try amount(balance["activeCredits"], currency)
      guard try amount(balance["gross"], currency) == outstanding + payments + credits else {
        throw ClientsFinanceProblem.unavailable
      }
      totals[currency, default: .init()].outstanding += outstanding
      totals[currency, default: .init()].payments += payments
      totals[currency, default: .init()].credits += credits
    }
    let net: [String: Decimal]?
    do {
      if let client { net = try await netPosition(client, invoices: invoices, totals: totals) } else { net = nil }
    }
    catch ClientsFinanceProblem.unavailable {
      // These extra inventories establish debtor net position independently of reviewed invoice balances.
      try check()
      net = nil
    }
    var schedule: [ClientsFinanceScheduleGroup]?
    if canSchedule {
      do { schedule = try await self.schedule(client, invoices: invoices, totals: totals) }
      catch ClientsFinanceProblem.unavailable {}
      catch is ChatFailure {}
    }
    try check()
    return .init(point: point, balances: totals, net: net, schedule: schedule)
  }

  func netPosition(_ client: ClientsFinanceClient, invoices: ClientsFinanceInventory,
    totals: [String: ClientsFinanceBalance]) async throws -> [String: Decimal]? {
    let ref = ChatValue.object(client.reference.mapValues(ChatValue.string))
    guard invoices.records.values.allSatisfy({ $0["economicDebtor"] == ref }) else { return nil }
    let point = invoices.point
    let ledger = point["ledgerId"].text
    let economic = try await inventory("invoice", client: client, ledgerId: ledger, basis: "economic_debtor", at: point)
    guard economic.records == invoices.records else { return nil }
    var result = totals.mapValues(\.outstanding)
    for kind in ["credit", "settlement"] {
      let sources = try await inventory(kind, client: client, ledgerId: ledger, basis: "economic_debtor", at: point)
      for (id, value) in sources.records {
        let source = ["kind": kind, kind + "Id": id]
        let response = try await read("/api/v1/finance/native/allocations/query", ["source": source, "snapshot": snapshot(point)])
        let capacity = response["capacity"]
        let compatibility = response["compatibility"]
        let currency = kind == "credit" ? value["calculation"]["currency"].text : value["money"]["currency"].text
        let original = kind == "credit" ? value["calculation"]["grossAmount"] : value["money"]["amount"]
        guard completeCoverage(response["coverage"], point), capacity["throughSequence"] == point["throughSequence"],
          capacity["source"] == .object(source.mapValues(ChatValue.string)), response["record"]["value"] == value,
          compatibility["basis"].text == "immutable_economic_anchors", compatibility["authority"] == value["authority"],
          compatibility["economicDebtor"] == ref, compatibility["currency"].text == currency,
          capacity["original"]["amount"] == original
        else { throw ClientsFinanceProblem.changed }
        let available = try amount(capacity["available"], currency)
        let allocated = try amount(capacity["activeAllocated"], currency)
        let refunds = try amount(capacity["recordedRefunds"], currency)
        guard try amount(capacity["original"], currency) == available + allocated + refunds else {
          throw ClientsFinanceProblem.unavailable
        }
        result[currency, default: 0] -= available
      }
    }
    return result
  }
}
