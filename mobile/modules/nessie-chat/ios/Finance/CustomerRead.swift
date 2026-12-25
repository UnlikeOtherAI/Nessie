import Foundation

struct CustomerLink: FinanceClientIdentity {
  let reference: [String: String]

  var crm: String {
    "/comms/records/deepcrm/" + ["teamId", "nativeObjectId", "nativeRecordId"].map {
      ClientsFinanceRead.escaped(reference[$0] ?? "")
    }.joined(separator: "/")
  }
}

struct CustomerRow: Identifiable {
  let link: CustomerLink
  let name: String
  let data: ChatValue
  let origin: ChatValue
  let fields: [ClientsFinanceContact]
  var id: String { link.reference["nativeRecordId"] ?? "" }

  init(_ row: ChatValue, binding: ChatValue, role: ChatValue, target: CustomerAddress?, origin: ChatValue) throws {
    self.data = row
    self.origin = origin
    let ref = row["reference"]
    let id = ref["nativeRecordId"].text
    let object = ref["nativeObjectId"].text
    let fields = ["provider", "organizationId", "teamId", "authorityBindingId", "nativeObjectId", "nativeRecordId"]
    let values = Dictionary(uniqueKeysWithValues: fields.map { ($0, ref[$0].text) })
    guard CustomerAddress.valid(id), CustomerAddress.valid(object), ref == .object(values.mapValues(ChatValue.string)),
      fields.prefix(4).allSatisfy({ ref[$0] == binding[$0] }), row["role"] == role["role"],
      object == role["nativeObjectId"].text, row["schemaVersion"] == role["schemaVersion"],
      target == nil || (id == target?.record && object == target?.object),
      case .array = row["redactedKeys"], case .array = row["contactFields"] else { throw CustomerError.changed }
    link = CustomerLink(reference: values)
    name = row["displayName"].text
    self.fields = ClientsFinanceContact.visible(row["contactFields"].items, redacted: row["redactedKeys"].items)
  }
}

private enum CustomerError: Error { case changed }

struct CustomerSearch: Equatable {
  var role = "business"
  var query = ""
  var cursors = [String]()
  var source = ChatValue.null
}

struct CustomerRead {
  let session: FinanceSession
  let selection: CustomerSearch
  let target: CustomerAddress?
  var offerCreation = false
  private let root = "/api/v1/finance/clients"

  struct Result {
    var rows = [CustomerRow]()
    var cursor = ""
    var source = ChatValue.null
    var state = ""
    var configure = false
    var creation: CustomerCreation?
  }

  func load() async throws -> Result {
    if let target, target.team != session.api.teamID { return Result(state: "invalid_route") }
    var result = Result()
    do {
      try await read(&result)
    } catch CustomerError.changed {
      result = Result(state: "source_changed")
    } catch let error as ChatFailure {
      let state = error.details["state"].text
      result.state = state.isEmpty ? (error.status == 403 ? "denied" : "unavailable") : state
    }
    if !["", "unconfigured", "unsupported", "denied", "unavailable", "schema_mismatch", "binding_changed",
         "not_found", "source_changed", "invalid_cursor", "invalid_route"].contains(result.state) {
      result.state = "unavailable"
    }
    if ["unconfigured", "unsupported", "schema_mismatch"].contains(result.state) {
      let settings = try? await session.api.get("/api/v1/comms/crm-authorities")
      result.configure = settings?["teams"].items.contains {
        $0.id == session.api.teamID && $0["canConfigure"].yes
      } == true
    }
    return result
  }

  private func read(_ result: inout Result) async throws {
    let caps = try await session.api.get(root + "/capabilities")
    guard caps["state"].text == "ready" else { result.state = caps["state"].text; return }
    let binding = caps["binding"]
    let origin = caps["provenance"]
    guard FinanceTeamRead(session: session).selected(binding), binding["provider"].text == "deepcrm",
      ["authorityBindingId", "authorityId", "namespaceId"].allSatisfy({ UUID(uuidString: binding[$0].text) != nil }),
      valid(origin) else { throw CustomerError.changed }
    if let target, target.binding != binding["authorityBindingId"].text { result.state = "binding_changed"; return }
    let roles = caps["roles"].items.filter { role in
      if let target { return role["nativeObjectId"].text == target.object }
      return role["role"].text == selection.role
    }
    guard roles.count == 1, let role = roles.first else { result.state = "unsupported"; return }
    guard role["state"].text == "ready" else { result.state = role["state"].text; return }
    guard ["business", "person"].contains(role["role"].text), !role["schemaVersion"].text.isEmpty
    else { throw CustomerError.changed }
    let fence = ChatValue.array([binding, caps["roles"], origin["authorityVersion"], origin["catalogSchemaVersion"]])
    guard selection.source == .null || selection.source == fence else { throw CustomerError.changed }
    result.source = fence
    var fields = ["role": selection.role, "authorityBindingId": binding["authorityBindingId"].text,
                  "query": selection.query, "limit": "25"]
    fields["cursor"] = selection.cursors.last
    if let target {
      fields = target.reference(session.api.organizationID)
    }
    let data = try await session.api.get(financePath(root + (target == nil ? "" : "/resolve"), fields))
    let provenance = data["provenance"]
    guard data["binding"] == binding, valid(provenance),
      provenance["authorityVersion"] == origin["authorityVersion"],
      provenance["catalogSchemaVersion"] == origin["catalogSchemaVersion"] else { throw CustomerError.changed }
    let rows = target == nil ? data["records"].items : [data["client"]]
    guard target != nil || data["records"] == .array(rows), rows.count <= 25 else { throw CustomerError.changed }
    result.rows = try rows.map { try CustomerRow($0, binding: binding, role: role, target: target, origin: provenance) }
    guard Set(result.rows.map(\.id)).count == rows.count else { throw CustomerError.changed }
    result.cursor = data["nextCursor"].text
    if offerCreation && target == nil {
      result.creation = try? await CustomerCreation.admit(session, binding: binding, role: role, origin: origin)
    }
  }

  private func valid(_ source: ChatValue) -> Bool {
    source["source"].text == "deepcrm" && source["visibility"].text == "current_viewer"
      && source["financialRecords"].text == "unavailable" && !source["authorityVersion"].text.isEmpty
      && !source["catalogSchemaVersion"].text.isEmpty
  }
}
