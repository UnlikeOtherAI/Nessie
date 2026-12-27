import Foundation

func complianceCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("compliance." + key, values)
}

func complianceFailure(_ error: Error) -> String {
  let prefix = "compliance.errors."
  switch (error as? ChatFailure)?.status {
  case 404: return prefix + "notFound"
  case 409: return prefix + "conflict"
  case 422: return prefix + "adapterUnavailable"
  case 502: return prefix + "fetchFailed"
  case 401, 403: return prefix + "denied"
  case 400: return prefix + "invalid"
  default: return prefix + "unavailable"
  }
}

struct ComplianceRead {
  let session: FinanceSession
  let entities: FinanceEntities
  let entity: String
  let dashboard: ChatValue
  let failure: String?

  static func read(_ session: FinanceSession) async throws -> Self {
    let raw = session.route.params["entityId"]
    async let listRead = HomeSource.read(session, "entities")
    async let defaultDashboard: Result<ChatValue, Error>? = raw == nil ? {
      do { return .success(try await dashboard(session, entity: "")) }
      catch { return .failure(error) }
    }() : nil
    let list = try await listRead
    let entities = try FinanceEntities(list.data, requested: raw, session: session)
    let entity = raw == nil ? "" : entities.id ?? ""
    do {
      guard !entities.invalid else {
        return Self(session: session, entities: entities, entity: "", dashboard: .null,
                    failure: "compliance.errors.invalid")
      }
      let data: ChatValue
      if let prefetched = await defaultDashboard {
        data = try prefetched.get()
      } else {
        data = try await dashboard(session, entity: entity)
      }
      return Self(session: session, entities: entities, entity: entity, dashboard: data, failure: nil)
    } catch {
      try Task.checkCancellation()
      return Self(session: session, entities: entities, entity: entity, dashboard: .null,
                  failure: complianceFailure(error))
    }
  }

  private static func dashboard(_ session: FinanceSession, entity: String) async throws -> ChatValue {
    let path = financePath("compliance/dashboard", ["entityId": entity])
    let data = try await session.scoped(path)
    let scope = FinanceTeamRead(session: session)
    guard LedgerAddress.day(data["asOfDate"].text), data["summary"] != .null else {
      throw URLError(.badServerResponse)
    }
    for key in ["obligations", "monitors", "recentChanges"] {
      guard case .array(let rows) = data[key], Set(rows.map(\.id)).count == rows.count,
        rows.allSatisfy({ row in
          UUID(uuidString: row.id) != nil && UUID(uuidString: row["entityId"].text) != nil
            && (entity.isEmpty || row["entityId"].text == entity) && (key == "recentChanges" || scope.selected(row))
        }) else { throw URLError(.badServerResponse) }
    }
    return data
  }

  static func catalogue(_ session: FinanceSession) async throws -> [ChatValue] {
    let data = try await FinanceTeamRead(session: session).read("/api/v1/finance/compliance/catalogue", nil)
    guard case .array(let rows) = data["countries"], Set(rows.map { $0["countryCode"].text }).count == rows.count,
      rows.allSatisfy({ row in
        let country = row["countryCode"]
        return country.text.count == 2 && row["exports"] == .array(row["exports"].items)
          && row["registers"] == .array(row["registers"].items)
          && row["registers"].items.allSatisfy { $0["countryCode"] == country }
      }) else { throw URLError(.badServerResponse) }
    return rows
  }
}

@MainActor
final class ComplianceActions: ObservableObject {
  @Published private(set) var busy = false
  @Published private(set) var notice = ""
  @Published private(set) var problem = ""

  func send(_ scope: ComplianceScope, path: String, method: String, input: [String: Any], status: String,
            deadlineError: ((String) -> Void)? = nil) {
    guard scope.current(), !busy else { return }
    let read = scope.read
    problem = ""
    notice = ""
    busy = true
    Task {
      defer { busy = false }
      do {
        let result = try await read.session.api.get("/api/v1/finance/" + path, method, input)
        guard scope.current() else { return }
        notice = try success(result, status: status, read: read)
        scope.refresh()
      } catch {
        guard scope.current() else { return }
        let key = complianceFailure(error)
        if let deadlineError { deadlineError(deadlineSaveFailure(key)) }
        else { problem = financeCopy(key) }
      }
    }
  }

  private func success(_ row: ChatValue, status: String, read: ComplianceRead) throws -> String {
    let scope = FinanceTeamRead(session: read.session)
    if status == "seeded" {
      guard row["entityId"].text == read.entity, case .array(let rows) = row["obligations"],
        rows.allSatisfy({ scope.selected($0) && $0["entityId"].text == read.entity })
      else { throw URLError(.badServerResponse) }
      return complianceCopy("status.seeded", ["count": String(rows.count), "year": String(row["taxYear"].count)])
    }
    if status == "check" {
      guard scope.selected(row["monitor"]) else { throw URLError(.badServerResponse) }
      let event = row["changeEvent"]
      return event == .null ? complianceCopy("status.checkUnchanged")
        : complianceCopy("status.checkChanged", ["count": String(event["diffs"].items.count)])
    }
    guard UUID(uuidString: row.id) != nil, status == "changeAcknowledged" || scope.selected(row)
    else { throw URLError(.badServerResponse) }
    return complianceCopy("status." + status)
  }
}
