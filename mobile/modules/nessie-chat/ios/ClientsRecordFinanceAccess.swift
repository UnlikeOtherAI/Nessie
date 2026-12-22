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
    try await pilot()
    return try await request(path, body)
  }

  private func request(_ path: String, _ body: [String: Any]? = nil) async throws -> ChatValue {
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
    let me = try await request("/api/auth/me")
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
    let capabilities = try await read("/api/v1/finance/clients/capabilities")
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
    let result = try await read(Self.query("/api/v1/finance/clients/resolve", reference))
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

    let contacts = ClientsFinanceContact.visible(fields, redacted: redacted)
    return ClientsFinanceClient(binding: binding, reference: reference, role: role,
      authorityVersion: provenance["authorityVersion"].text, catalogVersion: provenance["catalogSchemaVersion"].text,
      recordVersion: client["recordVersion"], name: client["displayName"].text, contacts: contacts)
  }

  func permissions() async throws -> ClientsFinancePermissions {
    let draft: ChatValue?
    do {
      let value = try await read("/api/v1/finance/drafts/capabilities")
      guard selected(value), value["contractVersion"] == .number(1),
        ["create", "edit", "revoke"].allSatisfy({ if case .flag = value["actions"][$0] { return true }; return false })
      else { throw ClientsFinanceProblem.changed }
      draft = value
    } catch is ChatFailure {
      // The native ledger and the draft list have independent entitlements.
      draft = nil
    }
    let context = try await read("/api/v1/finance/native/context")
    guard selected(context), context["contractVersion"] == .number(1),
      context["effects"].text == "unavailable", context["customerAvailability"].text == "not_asserted",
      case .array(let actions) = context["admittedActions"], case .object(let fields) = context,
      fields["ledger"] == ChatValue.null || UUID(uuidString: context["ledger"].id) != nil
    else { throw ClientsFinanceProblem.changed }
    return .init(drafts: draft, ledger: context["ledger"], actions: Set(actions))
  }

  /// Re-read the entitlements and resolve the original record again at the moment the result or
  /// destination will be used. Observation timestamps vary even when the source versions match.
  func revalidate(_ original: ClientsFinanceClient, permissions expected: ClientsFinancePermissions) async throws {
    guard try await permissions() == expected,
      try await client(previousBinding: original.binding) == original else { throw ClientsFinanceProblem.changed }
    try await pilot()
  }
}

struct ClientsFinancePermissions: Equatable {
  let drafts: ChatValue?
  let ledger: ChatValue
  let actions: Set<ChatValue>
  var canView: Set<String> {
    Set(actions.filter { $0["action"].text == "view" }.map { $0["resourceType"].text })
  }
}

struct ClientsFinanceContact: Equatable {
  static func visible(_ fields: [ChatValue], redacted: [ChatValue]) -> [Self] {
    let hidden = Set(redacted.map(\.text))
    return fields.compactMap { field -> ClientsFinanceContact? in
      guard ["email", "phone"].contains(field["type"].text), !hidden.contains(field["key"].text),
        !field["label"].text.isEmpty else { return nil }
      let value = field["value"]
      let text = value.text.isEmpty ? value.items.map(\.text).filter { !$0.isEmpty }
        .joined(separator: ", ") : value.text
      return text.isEmpty ? nil : ClientsFinanceContact(label: field["label"].text, value: text)
    }
  }

  let label: String
  let value: String
}

struct ClientsFinanceClient: Equatable, FinanceClientIdentity {
  let binding: ChatValue
  let reference: [String: String]
  let role: ChatValue
  let authorityVersion: String
  let catalogVersion: String
  let recordVersion: ChatValue
  let name: String
  let contacts: [ClientsFinanceContact]
}

protocol FinanceClientIdentity {
  var reference: [String: String] { get }
}

extension FinanceClientIdentity {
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
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    let json = try encoder.encode(reference)
    return ClientsFinanceRead.query("/finance/live/" + destination, ["client": String(decoding: json, as: UTF8.self)])
  }
}
