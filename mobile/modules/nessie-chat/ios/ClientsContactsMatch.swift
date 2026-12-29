import SwiftUI

/// Finding the other side: the contact to merge with, or the CRM record to link a
/// contact or one of its addresses to.
struct ContactsMatch: View {
  let api: ChatAPI
  let contact: ChatValue
  let authority: ChatValue
  let identity: ChatValue
  let action: String
  let close: (String?) -> Void
  @State private var lookup = ContactSearch()
  @State private var otherID = ""
  private var targetKind: String { lookup.kind }
  @State private var catalog: ChatValue = .null
  @State private var current: ChatValue = .null
  @State private var busy = false
  @State private var error = ""
  @State private var creating = false
  var merging: Bool { action == "merge" || action.hasPrefix("review:") }
  var team: String { contact["teamId"].text }
  var base: String { "/api/v1/comms/contacts/" + contactsID(contact.id) }
  /// The contact as last read: a refused link reloads it, so the next press is judged anew.
  var held: ChatValue { current == .null ? contact : current }
  var heldIdentity: ChatValue { held["identities"].items.first { $0.id == identity.id } ?? identity }
  var suggestion: ChatValue? { contact["suggestions"].items.first { "review:" + $0.id == action } }
  var personObject: String {
    let mapped = catalog["mapping"]["objects"]["person"].text
    if !mapped.isEmpty || authority["provider"].text != "deepcrm" { return mapped }
    return catalog["objects"].items.first { $0["key"] == authority["objectType"] }?.id ?? ""
  }
  var objectID: String {
    targetKind == "person" ? personObject : catalog["mapping"]["objects"][targetKind].text
  }
  var suggested: [ChatValue] {
    held["suggestions"].items.filter { $0["kind"].text == "link" && $0["record"] != .null }
  }
  var title: String {
    if merging { return contactsText(otherID.isEmpty ? "merge.pick.title" : "merge.title") }
    if action == "assign" { return contactsFill("assignment.title", ["address": contactsChannelKey(identity)]) }
    return contactsText("link.title")
  }
  var body: some View {
    NavigationStack {
      ThemedForm {
        if merging && !otherID.isEmpty {
          ContactsMergeReview(api: api, contactID: contact.id, otherID: otherID, suggestion: suggestion,
            busy: $busy, close: close)
        } else if action == "assign" && authority == .null {
          Text(contactsText("link.noAuthority"))
        } else {
          search
        }
        if busy { ProgressView() }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }.disabled(busy)
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(contactsText("fields.cancel")) { close(nil) }.disabled(busy) }
    }.interactiveDismissDisabled(busy)
    .sheet(isPresented: $creating) {
      let scope = RecordsScope(kind: "objects", provider: authority["provider"].text, team: team, object: objectID)
      RecordsForm(api: api, scope: scope, catalog: catalog, record: .null, suppliedSchema: .null,
        title: contactsText("assignment." + targetKind), context: "assign:" + identity.id) { recordID, object in
          creating = false
          let row: ChatValue = .object(["id": .string(recordID), "provider": authority["provider"],
            "objectId": .string(object)])
          perform(fallback: "assignment.saveFailed") { try await assign(row) }
        }
    }
    .task { await start() }
  }

  @ViewBuilder private var search: some View {
    if action == "assign" {
      Picker(contactsText("assignment.chooseTitle"), selection: $lookup.kind) {
        Text(contactsText("assignment.person")).tag("person")
        Text(contactsText("assignment.business")).tag("business")
        if catalog["mapping"]["objects"]["location"] != .null {
          Text(contactsText("assignment.location")).tag("location")
        }
      }
      if heldIdentity["assignment"] != .null {
        Button(contactsText("assignment.unlink"), role: .destructive) {
          perform(fallback: "assignment.unlinkFailed") { try await assign(nil) }
        }
      }
    }
    if merging { Text(contactsText("merge.pick.description")).font(.caption) }
    TextField(contactsText(merging ? "merge.pick.search" : "assignment.search"), text: $lookup.text)
      .autocorrectionDisabled().submitLabel(.search).onSubmit { runSearch() }
    Button(contactsText("contacts.search")) { runSearch() }
      .disabled(lookup.term.isEmpty)
    if merging && !lookup.searched { Text(contactsText("merge.pick.hint")).font(.caption) }
    if lookup.term.isEmpty && (action == "link" || action == "assign" && targetKind == "person") {
      ForEach(suggested, id: \.id) { row in
        Button(contactsText("assignment.suggested") + " · " + row["record"].label) { choose(suggestion: row) }
          .disabled(!held["canAct"].yes)
      }
    }
    ForEach(lookup.rows, id: \.self) { row in
      Button {
        perform(fallback: merging ? "merge.pick.failed" : "assignment.saveFailed") { try await select(row) }
      } label: {
        if merging {
          ContactsSideView(contact: row)
        } else {
          VStack(alignment: .leading) {
            Text(row.label)
            if !row["companyLabel"].text.isEmpty {
              Text(row["companyLabel"].text).font(.caption).foregroundStyle(.secondary)
            }
          }
        }
      }
    }
    if lookup.searched && lookup.rows.isEmpty && !busy && error.isEmpty {
      Text(contactsText(merging ? "merge.pick.empty" : "assignment.noResults"))
    }
    if !lookup.cursor.isEmpty {
      Button(contactsText(action != "assign" ? "profiles.showMore"
        : targetKind == "person" ? "assignment.morePeople"
        : targetKind == "business" ? "assignment.moreBusinesses" : "assignment.moreLocations")) {
        perform(fallback: "assignment.searchFailed") { try await search(more: true) }
      }
    }
    if action == "assign" && !objectID.isEmpty && !lookup.term.isEmpty {
      Button(contactsFill(targetKind == "person" ? "assignment.newPerson"
        : targetKind == "business" ? "assignment.newBusiness" : "assignment.newLocation", ["name": lookup.term])) {
        creating = true
      }
    }
  }

  private func start() async {
    if action == "assign" && authority != .null {
      do {
        catalog = try await api.get("/api/v1/comms/crm-profiles/" + contactsID(authority["provider"].text) + "/"
          + contactsID(team) + "/catalog")
      } catch { self.error = contactsText("assignment.crmFailed") }
    }
    if let suggestion {
      otherID = suggestion["contact"].id == contact.id ? suggestion["other"].id : suggestion["contact"].id
    } else if action.hasPrefix("review:with:") {
      otherID = String(action.dropFirst("review:with:".count))
    } else if action.hasPrefix("review:") && action != "review:choose" {
      error = contactsText("merge.gone")
    }
  }
  private func runSearch() {
    guard !lookup.term.isEmpty else { return }
    perform(fallback: merging ? "merge.pick.failed" : "assignment.searchFailed") { try await search() }
  }
  private func choose(suggestion: ChatValue) {
    let record = suggestion["record"]
    perform(fallback: "assignment.saveFailed") {
      if action == "link" {
        try await link(record, suggestion: suggestion.id)
      } else {
        try await assign(.object(["id": record["key"]["recordId"], "provider": record["key"]["provider"],
          "objectId": .string(personObject)]))
      }
    }
  }
  /// Never the server's sentence: the refusal's code says which of ours applies.
  private func reason(_ error: Error, fallback: String) -> String {
    guard let failure = error as? ChatFailure else { return contactsText(fallback) }
    if failure.status == nil && failure.code.isEmpty { return contactsText(fallback) }
    if failure.code == "CONTACT_FORBIDDEN" || failure.status == 403 {
      return contactsText("assignment.permissionsChanged")
    }
    if ["CRM_AUTHORITY_CHANGED", "CRM_UNAVAILABLE"].contains(failure.code) {
      return contactsText("assignment.authorityChanged")
    }
    if failure.code == "CONTACT_MERGED" || failure.status == 404 { return contactsText("assignment.contactGone") }
    if failure.status == 409 { return contactsText("assignment.changedElsewhere") }
    return contactsText(fallback)
  }
  private func perform(fallback: String, _ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true; error = ""
    Task {
      defer { busy = false }
      do { try await operation() } catch {
        self.error = reason(error, fallback: fallback)
        if let status = (error as? ChatFailure)?.status, status == 409 || status == 404 {
          if let fresh = try? await api.get(base), fresh["status"].text == "ready" { current = fresh["contact"] }
        }
      }
    }
  }
  private func search(more: Bool = false) async throws {
    let term = lookup.term
    let target = targetKind
    if !more { lookup.reset() }
    if merging {
      let found = try await api.get(contactsURL("/api/v1/comms/contacts/search", ["teamId": team, "q": term]))
      lookup.append(found["contacts"].items.filter { $0.id != contact.id }, next: "", for: term, kind: target)
      return
    }
    let page: ChatValue
    if action == "link" {
      page = try await api.get(contactsURL("/api/v1/comms/customers",
        ["teamId": team, "query": term, "cursor": lookup.cursor]))
    } else {
      let kind = target == "person" ? "contacts" : target == "business" ? "businesses" : "objects"
      page = try await api.get(contactsURL("/api/v1/comms/crm-records/" + kind, ["query": term, "teamId": team,
        "objectId": target == "location" ? objectID : "", "limit": "10", "cursor": lookup.cursor]))
    }
    guard ContactSearch.directoryReady(page) else { throw ChatFailure(message: contactsText("assignment.searchFailed")) }
    lookup.append(page["records"].items, next: page["nextCursor"].text, for: term, kind: target)
  }
  private func select(_ row: ChatValue) async throws {
    if merging {
      otherID = row.id
    } else if action == "assign" {
      try await assign(row)
    } else {
      try await link(row, suggestion: nil)
    }
  }
  private func link(_ row: ChatValue, suggestion: String?) async throws {
    var body: [String: Any] = ["key": row["key"].recordsJSON]
    if let suggestion { body["suggestionId"] = suggestion }
    try await api.get(base + "/record-link", "PUT", body)
    close(personRoute(row["key"], team: team))
  }
  private func assign(_ row: ChatValue?) async throws {
    let linked = heldIdentity["assignment"]
    let keys = ["kind", "provider", "objectId", "recordId"]
    var body: [String: Any] = ["requestId": UUID().uuidString, "expectedRevision": held["revision"].count,
      "expectedTarget": NSNull(), "target": NSNull()]
    if linked != .null {
      body["expectedTarget"] = Dictionary(uniqueKeysWithValues: keys.map { ($0, linked[$0].text) })
    }
    if let row {
      body["target"] = ["kind": targetKind, "provider": row["provider"].text, "objectId": row["objectId"].text,
        "recordId": row.id]
    }
    let result = try await api.get(base + "/identities/" + contactsID(identity.id) + "/assignment", "PUT", body)
    close("/comms/customers/" + contactsID(result["contactId"].text))
  }
}
