import Foundation

extension FinanceSession {
  // The list has no team envelope. Every draft and its bill-to reference must match the viewer.
  func draftInventory(_ path: String, limit: Int) async throws -> ChatValue {
    let page = try await api.get("/api/v1/finance/" + path)
    let rows = page["drafts"].items
    let scope = FinanceTeamRead(session: self)
    guard active, page["drafts"] == .array(rows), rows.count <= limit,
      page["financialMeaning"].text == "draft_intent_only",
      Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ scope.selected($0) && scope.selected($0["billTo"]["reference"])
        && UUID(uuidString: $0.id) != nil && $0["deletedAt"] == .null }),
      (page["nextAfterId"] == .null && page["coverage"].text == "exhausted")
        || (page["coverage"].text == "page" && UUID(uuidString: page["nextAfterId"].text) != nil)
    else { throw URLError(.badServerResponse) }
    return page
  }
}

/// Customer documents belong to one of the active businesses of this team.
struct FinanceBooks {
  let entities: FinanceEntities
  let context: ChatValue
  let drafts: ChatValue
  let failed: Bool
  var ledger: String { context["ledger"].id }

  static func read(_ session: FinanceSession) async throws -> Self {
    let requestedEntity = session.route.params["entityId"]
    let defaultEntity = requestedEntity == nil
    let used = session.business
    let chosen = defaultEntity ? FinanceBusiness.chosen(session) : nil
    async let listRead = HomeSource.read(session, "entities")
    async let draftsRead = HomeSource.read(session, "drafts/capabilities")
    async let defaultNative = HomeSource.read(
      session, FinanceEntities.path("native/context", chosen), enabled: defaultEntity)
    let list = try await listRead
    guard !list.failed else { throw URLError(.badServerResponse) }
    let entities = try FinanceEntities(list.data, requested: requestedEntity, session: session)
    guard !entities.invalid else { throw URLError(.badURL) }
    if defaultEntity {
      FinanceBusiness.gone(entities, session)
      if let used, used != session.business { return try await read(session) }
    }
    let native: HomeSource
    let access: HomeSource
    if defaultEntity {
      (native, access) = try await (defaultNative, draftsRead)
    } else {
      async let scopedNative = HomeSource.read(session, entities.path("native/context"))
      (native, access) = try await (scopedNative, draftsRead)
    }
    let context = native.data
    if context != .null {
      guard context["contractVersion"] == .number(1), case .array = context["admittedActions"],
        entities.id == nil || context["entity"].id == entities.id,
        context["ledger"] == .null || UUID(uuidString: context["ledger"].id) != nil,
        context["effects"].text == "unavailable", context["customerAvailability"].text == "not_asserted"
      else { throw URLError(.badServerResponse) }
    }
    guard access.data == .null || access.data["contractVersion"] == .number(1)
    else { throw URLError(.badServerResponse) }
    return Self(entities: entities, context: context, drafts: access.data, failed: native.failed || access.failed)
  }

  func allows(_ kind: String, _ action: String = "view") -> Bool {
    context["admittedActions"].items.contains {
      $0["resourceType"].text == "finance_" + kind && $0["action"].text == action
    }
  }

  var canSummarize: Bool {
    !ledger.isEmpty && ["invoice", "credit", "settlement"].allSatisfy { allows($0) }
  }
}
