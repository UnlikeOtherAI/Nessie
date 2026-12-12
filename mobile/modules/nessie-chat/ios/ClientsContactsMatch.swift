import SwiftUI

struct ContactsMatch: View {
  let api: ChatAPI
  let contact: ChatValue
  let authority: ChatValue
  let identity: ChatValue
  let action: String
  let close: (String?) -> Void
  @State private var query = ""
  @State private var results: [ChatValue] = []
  @State private var other: ChatValue = .null
  @State private var targetKind = "person"
  @State private var catalog: ChatValue = .null
  @State private var keeping = ""
  @State private var keepRecord = "survivor"
  @State private var combine = false
  @State private var busy = false
  @State private var error = ""
  @State private var cursor = ""
  @State private var creating = false
  @State private var searched = false
  var merging: Bool { action == "merge" || action.hasPrefix("review:") }
  var team: String { contact["teamId"].text }
  var base: String { "/api/v1/comms/contacts/" + contactsID(contact.id) }
  var suggestion: ChatValue? { contact["suggestions"].items.first { "review:" + $0.id == action } }
  var objectID: String { catalog["mapping"]["objects"][targetKind].text }
  var body: some View {
    NavigationStack {
      Form {
        if other == .null {
          if action == "assign" {
            Picker(contactsText("assignment.chooseTitle"), selection: $targetKind) {
              Text(contactsText("assignment.person")).tag("person")
              Text(contactsText("assignment.business")).tag("business")
              if catalog["mapping"]["objects"]["location"] != .null { Text(contactsText("assignment.location")).tag("location") }
            }.onChange(of: targetKind) { _ in results = []; searched = false; cursor = "" }
            if identity["assignment"] != .null {
              Button(contactsText("assignment.unlink"), role: .destructive) { perform { try await assign(nil) } }
            }
          }
          TextField(contactsText(merging ? "merge.pick.search" : "assignment.search"), text: $query)
            .submitLabel(.search).onSubmit { perform { try await search() } }
          Button(contactsText("contacts.search")) { perform { try await search() } }.disabled(query.trimmingCharacters(in: .whitespaces).isEmpty)
          ForEach(results, id: \.self) { row in
            Button(row.label) { perform { try await select(row) } }
          }
          if searched && results.isEmpty { Text(contactsText(merging ? "merge.pick.empty" : "assignment.noResults")) }
          if !cursor.isEmpty { Button(contactsText("profiles.showMore")) { perform { try await search(more:true) } } }
          if action == "assign" && !objectID.isEmpty && !query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
            Button(contactsText(targetKind == "person" ? "assignment.newPerson" : targetKind == "business" ? "assignment.newBusiness" : "assignment.newLocation").replacingOccurrences(of:"{{name}}",with:query)) { creating = true }
          }
          if action == "link" {
            ForEach(contact["suggestions"].items.filter { $0["kind"].text == "link" && $0["record"] != .null }, id: \.id) { row in
              Button(contactsText("assignment.suggested") + " · " + row["record"].label) {
                perform { try await link(row["record"], suggestion: row.id) }
              }.disabled(!row["canAct"].yes)
            }
          }
        } else {
          Text(contactsText("merge.description"))
          Picker(contactsText("merge.keepContact"), selection: $keeping) {
            Text(contact.label).tag(contact.id); Text(other.label).tag(other.id)
          }
          if conflict {
            Picker(contactsText("merge.keepRecord"), selection: $keepRecord) {
              Text(survivor["recordLink"]["record"].label).tag("survivor")
              Text(merged["recordLink"]["record"].label).tag("merged")
            }
            Toggle(contactsText(survivor["recordLink"]["key"]["provider"].text == "hubspot" ? "merge.hubSpot" : "merge.deepCrm"), isOn: $combine)
          }
          Button(contactsText("merge.submit"), role: .destructive) { perform { try await submitMerge() } }.disabled(!other["canAct"].yes || !contact["canAct"].yes)
        }
        if busy { ProgressView() }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }.disabled(busy)
      .navigationTitle(contactsText(merging ? "merge.title" : "link.title"))
      .toolbar { Button(contactsText("fields.cancel")) { close(nil) }.disabled(busy) }
    }.interactiveDismissDisabled(busy)
    .sheet(isPresented:$creating) {
      let scope = RecordsScope(kind:"objects", provider:authority["provider"].text, team:team, object:objectID)
      RecordsForm(api:api, scope:scope, catalog:catalog, record:.null, suppliedSchema:.null,
        title:contactsText(targetKind == "person" ? "assignment.person" : targetKind == "business" ? "assignment.business" : "assignment.location"),
        context:"assign:" + identity.id) { recordID,object in
          creating = false
          let row: ChatValue = .object(["id":.string(recordID),"provider":authority["provider"],"objectId":.string(object)])
          perform { try await assign(row) }
        }
    }
    .task {
      do {
        if action == "assign" {
          catalog = try await api.get("/api/v1/comms/crm-profiles/" + contactsID(authority["provider"].text) + "/" + contactsID(team) + "/catalog")
        }
        if let suggestion {
          let peer = suggestion["contact"].id == contact.id ? suggestion["other"] : suggestion["contact"]
          try await select(peer)
        } else if action.hasPrefix("review:with:") {
          try await loadPeer(String(action.dropFirst("review:with:".count)))
        }
      } catch { self.error = error.localizedDescription }
    }
  }
  var survivor: ChatValue { keeping == contact.id ? contact : other }
  var merged: ChatValue { keeping == contact.id ? other : contact }
  var conflict: Bool { let a = survivor["recordLink"]["key"], b = merged["recordLink"]["key"]; return a != .null && b != .null && a != b }
  @MainActor func perform(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }; busy = true; error = ""
    Task { defer { busy = false }; do { try await operation() } catch { self.error = error.localizedDescription } }
  }
  func search(more: Bool = false) async throws {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if !more { results = []; cursor = "" }
    searched = true
    if merging {
      results = try await api.get(contactsURL("/api/v1/comms/contacts/search", ["teamId":team,"q":q]))["contacts"].items.filter { $0.id != contact.id }
    } else if action == "link" {
      let page = try await api.get(contactsURL("/api/v1/comms/customers", ["teamId":team,"query":q,"cursor":cursor]))
      results += page["records"].items; cursor = page["nextCursor"].text
    } else {
      let kind = targetKind == "person" ? "contacts" : targetKind == "business" ? "businesses" : "objects"
      let page = try await api.get(contactsURL("/api/v1/comms/crm-records/" + kind, ["query":q,"teamId":team,"objectId":targetKind == "location" ? objectID : "","limit":"10","cursor":cursor]))
      results += page["records"].items; cursor = page["nextCursor"].text
    }
  }
  func loadPeer(_ id: String) async throws {
    let row = try await api.get("/api/v1/comms/contacts/" + contactsID(id))["contact"]
    guard row != .null && row.id != contact.id else { throw ChatFailure(message: contactsText("merge.alreadyMerged")) }
    other = row
    let older = (contact["identities"].items.map { $0["firstSeenAt"].text }.min() ?? "") <= (row["identities"].items.map { $0["firstSeenAt"].text }.min() ?? "")
    keeping = (contact["recordLink"] == .null) == (row["recordLink"] == .null) ? (older ? contact.id : row.id) : (contact["recordLink"] == .null ? row.id : contact.id)
    combine = contact["recordLink"]["key"]["provider"].text == "deepcrm"
  }
  func select(_ row: ChatValue) async throws {
    if merging { try await loadPeer(row.id) }
    else if action == "assign" { try await assign(row) }
    else { try await link(row, suggestion: nil) }
  }
  func link(_ row: ChatValue, suggestion: String?) async throws {
    var body: [String: Any] = ["key":row["key"].recordsJSON]
    if let suggestion { body["suggestionId"] = suggestion }
    try await api.get(base + "/record-link", "PUT", body)
    close(personRoute(row["key"], team: team))
  }
  func assign(_ row: ChatValue?) async throws {
    let current = identity["assignment"]
    let keys = ["kind","provider","objectId","recordId"]
    var body: [String: Any] = ["requestId":UUID().uuidString,"expectedRevision":contact["revision"].count,"expectedTarget":NSNull(),"target":NSNull()]
    if current != .null { body["expectedTarget"] = Dictionary(uniqueKeysWithValues: keys.map { ($0,current[$0].text) }) }
    if let row { body["target"] = ["kind":targetKind,"provider":row["provider"].text,"objectId":row["objectId"].text,"recordId":row.id] }
    let result = try await api.get(base + "/identities/" + contactsID(identity.id) + "/assignment", "PUT", body)
    close("/comms/customers/" + contactsID(result["contactId"].text))
  }
  func submitMerge() async throws {
    guard contact["teamId"].text == api.teamID && other["teamId"].text == api.teamID && survivor["canAct"].yes && merged["canAct"].yes else { throw ChatFailure(message:contactsText("merge.forbidden")) }
    var body: [String: Any] = ["mergedContactId":merged.id,"mergedRevision":merged["revision"].count,"survivorRevision":survivor["revision"].count]
    if let suggestion { body["suggestionId"] = suggestion.id }
    if conflict { body["crm"] = ["keepRecordOf":keepRecord,"mergeRecords":combine] as [String:Any] }
    let survivorPath = "/api/v1/comms/contacts/" + contactsID(survivor.id)
    do {
      let result = try await api.get(survivorPath + "/merge", "POST", body)
      close("/comms/customers/" + contactsID(result["survivorId"].text))
    } catch {
      // The local merge can commit before DeepCRM returns an approval challenge.
      // Reconcile both identities without sending another merge.
      let original = error
      let old = Set(survivor["merges"].items.map(\.id))
      let gone = try await api.get("/api/v1/comms/contacts/" + contactsID(merged.id))
      guard gone["status"].text == "merged" && gone["survivorId"].text == survivor.id else { throw original }
      let fresh = try await api.get(survivorPath)["contact"]
      guard fresh["teamId"].text == api.teamID && fresh["merges"].items.contains(where:{
        !old.contains($0.id) && $0["mergedId"].text == merged.id && $0["unmergedAt"] == .null
      }) else { throw original }
      close("/comms/customers/" + contactsID(survivor.id) + "?section=history")
    }
  }
}
