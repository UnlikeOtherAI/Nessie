import Foundation

// The production reader is compiled with this transport in place of ChatAPI.
// The barrier holds a real read across an authority change without sleeps.
actor HeldResponse {
  var started = false
  var ready: CheckedContinuation<Void, Never>?
  var release: CheckedContinuation<Void, Never>?

  func hold() async {
    started = true
    ready?.resume()
    await withCheckedContinuation { release = $0 }
  }
  func waitUntilStarted() async {
    if !started { await withCheckedContinuation { ready = $0 } }
  }
  func finish() { release?.resume() }
}

private func id(_ n: Int) -> String { String(format: "10000000-0000-4000-8000-%012d", n) }

final class ChatAPI {
  struct Scope { let organization = id(1) }
  struct Drafts { let scope = Scope() }
  let drafts = Drafts()
  let userID = id(2), teamID = id(3), generation = "page"
  var credentialRevision = 1, isActive = true
  let barrier = HeldResponse()
  let record = ClientsFinanceRecord(provider: "deepcrm", teamId: id(3), authorityId: id(4),
    role: "person", objectId: "people", recordId: "one")
  var change = ""
  var financeRequests = 0
  var heldFirstLedgerPage = false

  func get(_ path: String, _ method: String, _ body: [String: Any]?) async throws -> ChatValue {
    let org = change == "organization" ? id(9) : drafts.scope.organization
    let team = change == "team" ? id(9) : teamID
    if path == "/api/auth/me" {
      return .object(["user": .object(["id": .string(userID), "superAdmin": .flag(change != "pilot")]),
        "context": .object(["organizationId": .string(org), "teamId": .string(team)])])
    }
    financeRequests += 1
    let bindingID = change == "binding" ? id(9) : id(5)
    let role = change == "role" ? "business" : record.role
    let binding: [String: String] = ["organizationId": org, "teamId": team, "provider": "deepcrm",
      "authorityBindingId": bindingID, "authorityId": change == "authority" ? id(9) : id(4),
      "namespaceId": id(6)]
    let provenance = ChatValue.object(["source": "deepcrm", "financialRecords": "unavailable",
      "visibility": "current_viewer", "authorityVersion": change == "authorityVersion" ? "2" : "1",
      "catalogSchemaVersion": change == "catalog" ? "2" : "1",
      "observedAt": String(financeRequests)].mapValues(ChatValue.string))
    let schema = change == "schema" ? "2" : "1"
    if path == "/api/v1/finance/clients/capabilities" {
      let role = ChatValue.object(["role": role, "state": "ready", "nativeObjectId": record.objectId,
        "schemaVersion": schema].mapValues(ChatValue.string))
      return .object(["state": .string("ready"), "binding": .object(binding.mapValues(ChatValue.string)),
        "roles": .array([role]), "provenance": provenance])
    }
    if path.hasPrefix("/api/v1/finance/clients/resolve?") {
      let reference = ["organizationId": org, "teamId": team, "provider": record.provider,
        "authorityBindingId": bindingID, "nativeObjectId": record.objectId, "nativeRecordId": record.recordId]
      return .object(["binding": .object(binding.mapValues(ChatValue.string)), "provenance": provenance,
        "client": .object(["reference": .object(reference.mapValues(ChatValue.string)), "role": .string(role),
          "schemaVersion": .string(schema), "redactedKeys": .array([]), "contactFields": .array([])])])
    }
    if path == "/api/v1/finance/drafts/capabilities" {
      return .object(["organizationId": .string(org), "teamId": .string(team), "contractVersion": .number(1),
        "actions": .object(["edit": .flag(change != "draftRights"), "revoke": .flag(false), "create": .flag(false)])])
    }
    if path == "/api/v1/finance/native/context" {
      return .object(["organizationId": .string(org), "teamId": .string(team), "contractVersion": .number(1),
        "ledger": .object(["id": .string(change == "ledger" ? id(9) : id(7))]), "effects": .string("unavailable"),
        "customerAvailability": .string("not_asserted"), "admittedActions": .array(change == "permission" ? [] :
          ["finance_invoice", "finance_credit", "finance_settlement"].map {
            .object(["resourceType": .string($0), "action": .string("view")])
          })])
    }
    precondition(["invoices", "credits", "settlements"].contains { path == "/api/v1/finance/native/\($0)/query" }, path)
    if !heldFirstLedgerPage {
      heldFirstLedgerPage = true
      await barrier.hold()
    }
    let sequence = ChatValue.string("0")
    let point = ChatValue.object(["organizationId": .string(org), "teamId": .string(team),
      "ledgerId": .string(id(7)), "throughSequence": sequence, "knownThrough": .string("2026-12-01T18:00:00.000Z"),
      "effectiveThrough": .string("2026-12-01T18:00:00.000Z")])
    let coverage = ChatValue.object(["basis": .string("native_recorded_only"), "point": point,
      "externalBooks": .string("not_assessed"), "principal": .string("complete"), "associations": .string("complete"),
      "payments": .string("complete"), "credits": .string("complete"), "refunds": .string("complete"),
      "settlements": .string("complete")])
    let data = try JSONSerialization.data(withJSONObject: body!["filter"]!, options: [.fragmentsAllowed])
    let filter = change == "unexpectedFilter" ? ChatValue.object([:]) : try JSONDecoder().decode(ChatValue.self, from: data)
    return .object(["snapshot": point, "filter": filter, "coverage": coverage, "nextCursor": .null,
      "sourceIdentity": .string(String(repeating: "a", count: 64)), "pageCoverage": .string("exhausted"),
      "settlements": .array([]), "page": .object(["documents": .array([]), "throughSequence": sequence,
        "coverage": .string("exhausted"), "nextAfterId": .null])])
  }
}

@main struct FinanceRaceRegression {
  static func main() async throws {
    for change in ["none", "binding", "role", "authority", "authorityVersion", "catalog", "schema",
      "organization", "team", "permission", "draftRights", "ledger", "pilot", "cancel"] {
      for tap in [false, true] {
        let api = ChatAPI()
        let read = ClientsFinanceRead(api, api.record)
        let client = try await read.client(previousBinding: nil)
        let rights = try await read.permissions()
        let operation = Task {
          if tap { await api.barrier.hold() }
          else { _ = try await read.summary(client, ledgerId: rights.ledger.id, canSchedule: false) }
          try await read.revalidate(client, permissions: rights)
          try read.check()
        }
        await api.barrier.waitUntilStarted()
        api.change = change
        let count = api.financeRequests
        if change == "cancel" { operation.cancel() }
        await api.barrier.finish()
        let accepted: Bool
        do { try await operation.value; accepted = true } catch { accepted = false }
        precondition(accepted == (change == "none"), "\(change) \(tap ? "tap" : "late ledger response")")
        if ["pilot", "organization", "team", "cancel"].contains(change) {
          precondition(count == api.financeRequests, "Protected query after retirement: \(change)")
        }
      }
    }
    print("Passed 28 client Finance publication and handoff scenarios")
    for change in ["none", "unexpectedFilter"] {
      let api = ChatAPI()
      api.heldFirstLedgerPage = true
      api.change = change
      let read = ClientsFinanceRead(api, api.record)
      do {
        let summary = try await read.summary(nil, ledgerId: id(7), canSchedule: false)
        precondition(change == "none" && summary.net == nil && summary.balances.isEmpty)
      } catch ClientsFinanceProblem.changed {
        precondition(change == "unexpectedFilter")
      }
      precondition(api.financeRequests == 1, "Team summaries must not query a single debtor's position")
    }
  }
}
