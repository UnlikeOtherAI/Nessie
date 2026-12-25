import NessieUI
import SwiftUI

struct CustomerCreation: Identifiable {
  let admission: ChatValue
  var id: String { admission["nativeObjectId"].text }
  var binding: ChatValue { admission["binding"] }
  var role: String { admission["role"].text }
  var scope: RecordsScope {
    RecordsScope(kind: "objects", provider: "deepcrm", team: binding["teamId"].text, object: id)
  }

  static func admit(_ session: FinanceSession, binding: ChatValue,
                    role: ChatValue, origin: ChatValue) async throws -> Self? {
    let fields = ["authorityBindingId": binding["authorityBindingId"].text,
                  "nativeObjectId": role["nativeObjectId"].text, "role": role["role"].text]
    let path = financePath("/api/v1/finance/clients/create-admission", fields)
    let result = try await session.api.get(path)
    guard session.active, result["binding"] == binding, result["principalId"].text == session.api.userID,
      ["role", "nativeObjectId", "objectType", "schemaVersion"].allSatisfy({ role[$0] == result[$0] }),
      UUID(uuidString: result["nativeObjectId"].text) != nil, result["nativeSchemaVersion"] != .null,
      String(result["nativeSchemaVersion"].count) == origin["catalogSchemaVersion"].text,
      result["provenance"]["authorityVersion"] == origin["authorityVersion"],
      result["provenance"]["catalogSchemaVersion"] == origin["catalogSchemaVersion"],
      ["allowed", "approval_required"].contains(result["create"].text) else { return nil }
    return Self(admission: result)
  }

  func form(_ session: FinanceSession, query: String, done: @escaping (CustomerRow?) -> Void) -> some View {
    FinanceRead(session: session, load: {
      let catalog = try await session.api.get(scope.profile + "/catalog")
      let schema = try await session.api.get(scope.base + "/schema")
      guard catalog["teamId"].text == scope.team, catalog["provider"].text == scope.provider,
        schema["authorityId"] == binding["authorityId"], schema["objectId"].text == id,
        schema["authorityVersion"] == admission["provenance"]["authorityVersion"]
      else { throw URLError(.badServerResponse) }
      return (catalog, schema)
    }, content: { pair, valid, _ in
      let (catalog, schema) = pair
      let name = schema["nameField"].text
      let personal = schema["fields"].items.contains { $0["key"].text == name && $0["type"].text == "personal_name" }
      let initial: ChatValue = personal ? .object(["first": .string(query)]) : .string(query)
      RecordsForm(api: session.api, scope: scope, catalog: catalog, record: .null, suppliedSchema: schema,
                  title: draftCopy("createClient"), initial: name.isEmpty || query.isEmpty ? [:] : [name: initial],
                  context: session.route.path + "/" + role) { record, object in
        guard valid(), object == id else { done(nil); return }
        Task { @MainActor in done(try? await resolve(session, record: record)) }
      }
    })
  }

  private func resolve(_ session: FinanceSession, record: String) async throws -> CustomerRow? {
    var reference = binding.documentFields.mapValues(\.text)
    reference["nativeRecordId"] = record
    reference["nativeObjectId"] = id
    guard let target = CustomerAddress(reference: reference) else { return nil }
    let result = try await CustomerRead(session: session, selection: .init(role: role), target: target).load()
    guard let row = result.rows.first, result.source.items.first == binding, row.data["role"].text == role,
      row.origin["authorityVersion"] == admission["provenance"]["authorityVersion"],
      row.origin["catalogSchemaVersion"] == admission["provenance"]["catalogSchemaVersion"]
    else { return nil }
    return row
  }
}
