import Foundation

enum ClientsFinanceProblem: Error, Equatable {
  case denied, changed, unavailable, tooMany

  var key: String {
    switch self {
    case .denied: return "state.denied"
    case .changed: return "live.states.source_changed"
    case .unavailable: return "state.unavailable"
    case .tooMany: return "state.tooMany"
    }
  }
}

struct ClientsFinanceRecord: Hashable {
  let provider: String
  let teamId: String
  let authorityId: String
  let role: String
  let objectId: String
  let recordId: String
}

/// The request start bounds the entire batch, including any callbacks derived from it.
struct ClientsFinanceRead {
  let api: ChatAPI
  let record: ClientsFinanceRecord
  let expires = ProcessInfo.processInfo.systemUptime + 30
  let revision: Int

  init(_ api: ChatAPI, _ record: ClientsFinanceRecord) {
    self.api = api
    self.record = record
    self.revision = api.credentialRevision
  }

  var organization: String { api.drafts.scope.organization }

  func check() throws {
    try Task.checkCancellation()
    guard api.isActive, api.teamID == record.teamId, api.credentialRevision == revision,
      ProcessInfo.processInfo.systemUptime < expires else { throw ClientsFinanceProblem.unavailable }
  }

  func read(_ path: String, _ body: [String: Any]? = nil) async throws -> ChatValue {
    try check()
    let result = try await api.get(path, body == nil ? "GET" : "POST", body)
    try check()
    return result
  }

  func pilot() async throws {
    guard record.provider == "deepcrm", ["business", "person"].contains(record.role),
      [organization, record.teamId, record.authorityId].allSatisfy({ UUID(uuidString: $0) != nil }),
      [record.objectId, record.recordId].allSatisfy(Self.safeIdentifier)
    else { throw ClientsFinanceProblem.changed }
    let me = try await read("/api/auth/me")
    guard !api.userID.isEmpty, me["user"].id == api.userID, me["user"]["superAdmin"].yes,
      selected(me["context"]) else { throw ClientsFinanceProblem.denied }
  }

  func selected(_ value: ChatValue) -> Bool {
    value["organizationId"].text == organization && value["teamId"].text == record.teamId
  }

  // Native CRM ids are opaque and may contain slashes. Encode each segment separately at the doorway.
  static func safeIdentifier(_ value: String) -> Bool {
    !value.isEmpty && value.utf16.count <= 200 && value != "." && value != ".."
      && value.rangeOfCharacter(from: CharacterSet.controlCharacters) == nil
  }

  static func escaped(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: CharacterSet(
      charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")) ?? ""
  }

  static func query(_ path: String, _ fields: [String: String]) -> String {
    path + "?" + fields.keys.sorted().map { escaped($0) + "=" + escaped(fields[$0]!) }.joined(separator: "&")
  }

  func validProvenance(_ value: ChatValue) -> Bool {
    value["source"].text == record.provider && value["visibility"].text == "current_viewer"
      && value["financialRecords"].text == "unavailable"
      && !value["authorityVersion"].text.isEmpty && !value["catalogSchemaVersion"].text.isEmpty
  }

  func client(previousBinding: ChatValue?) async throws -> ClientsFinanceClient {
    try await pilot()
    let capabilities = try await read("/api/finance/clients/capabilities")
    let binding = capabilities["binding"]
    let roles = capabilities["roles"].items.filter { $0["role"].text == record.role }
    guard capabilities["state"].text == "ready", selected(binding),
      binding["provider"].text == record.provider, binding["authorityId"].text == record.authorityId,
      UUID(uuidString: binding["authorityBindingId"].text) != nil, UUID(uuidString: binding["namespaceId"].text) != nil,
      previousBinding == nil || previousBinding == binding,
      roles.count == 1, let role = roles.first, role["state"].text == "ready",
      role["nativeObjectId"].text == record.objectId, !role["schemaVersion"].text.isEmpty,
      validProvenance(capabilities["provenance"])
    else { throw ClientsFinanceProblem.changed }

    let reference = ["organizationId": organization, "teamId": record.teamId, "provider": record.provider,
      "authorityBindingId": binding["authorityBindingId"].text, "nativeObjectId": record.objectId,
      "nativeRecordId": record.recordId]
    let result = try await read(Self.query("/api/finance/clients/resolve", reference))
    let client = result["client"]
    let provenance = result["provenance"]
    guard result["binding"] == binding, client["reference"] == .object(reference.mapValues(ChatValue.string)),
      validProvenance(provenance),
      ["authorityVersion", "catalogSchemaVersion"].allSatisfy({ provenance[$0] == capabilities["provenance"][$0] }),
      client["role"] == role["role"], client["schemaVersion"] == role["schemaVersion"],
      case .array(let redacted) = client["redactedKeys"],
      redacted.allSatisfy({ if case .string = $0 { return true }; return false }),
      case .array(let fields) = client["contactFields"]
    else { throw ClientsFinanceProblem.changed }

    let hidden = Set(redacted.map(\.text))
    let contacts = fields.compactMap { field -> ClientsFinanceContact? in
      guard ["email", "phone"].contains(field["type"].text), !hidden.contains(field["key"].text),
        !field["label"].text.isEmpty else { return nil }
      let value = field["value"]
      let text = value.text.isEmpty ? value.items.map(\.text).filter { !$0.isEmpty }.joined(separator: ", ") : value.text
      return text.isEmpty ? nil : ClientsFinanceContact(label: field["label"].text, value: text)
    }
    return ClientsFinanceClient(binding: binding, reference: reference, name: client["displayName"].text, contacts: contacts)
  }
}

struct ClientsFinanceContact {
  let label: String
  let value: String
}

struct ClientsFinanceClient {
  let binding: ChatValue
  let reference: [String: String]
  let name: String
  let contacts: [ClientsFinanceContact]

  var financePath: String {
    "/finance/live/clients/" + ["provider", "teamId", "authorityBindingId", "nativeObjectId", "nativeRecordId"]
      .map { ClientsFinanceRead.escaped(reference[$0]!) }.joined(separator: "/")
  }

  var draftsPath: String {
    ClientsFinanceRead.query("/finance/live/drafts", reference.filter {
      ["authorityBindingId", "nativeObjectId", "nativeRecordId"].contains($0.key)
    })
  }

  func inventoryPath(_ destination: String) throws -> String {
    let json = try JSONEncoder().encode(reference)
    return ClientsFinanceRead.query("/finance/live/" + destination, ["client": String(decoding: json, as: UTF8.self)])
  }
}
