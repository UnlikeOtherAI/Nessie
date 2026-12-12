import SwiftUI

struct ClientsInboxAssignment: View {
  let api: ChatAPI
  let contact: ChatValue
  let identity: ChatValue
  let completed: () async -> Void
  var suggestion: ChatValue = .null
  var choose: (([String: String]) -> Void)? = nil
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @State private var personObject = ""
  @State private var locationObject = ""
  @State private var catalog = ChatValue.null
  @State private var provider = ""
  @State private var creating = ""
  @State private var cursors: [String: String] = [:]
  @State private var rows: [Match] = []
  @State private var error = ""
  @State private var ready = false
  @State private var busy = false
  @State private var request = UUID()
  @State private var lastTarget: [String: String]?
  @State private var conflict = false

  private struct Match: Hashable {
    var name: String
    var target: [String: String]
  }

  var body: some View {
    NavigationStack {
      List {
        Text(choose == nil ? identity["senderKey"].text : suggestion["displayName"].text).font(.headline)
        if !identity["assignment"]["label"].text.isEmpty { Text(identity["assignment"]["label"].text) }
        TextField(inboxText("crm.assignment.search"), text: $search)
        if !ready && error.isEmpty { ProgressView() }
        if conflict { Button(inboxText("tickets.retry")) { Task { await completed(); dismiss() } } }
        if !search.isEmpty && rows.isEmpty && ready { Text(inboxText("crm.assignment.noResults")).font(.caption) }
        ForEach(rows, id: \.self) { row in
          Button {
            if let choose { choose(row.target); dismiss() }
            else { Task { await assign(row.target) } }
          } label: {
            VStack(alignment: .leading) {
              Text(row.name)
              Text(inboxText("crm.assignment." + (row.target["kind"] ?? "person"))).font(.caption)
            }
          }
        }
        ForEach(["person", "business", "location"], id: \.self) { kind in
          if let cursor = cursors[kind], !cursor.isEmpty {
            Button(inboxText(kind == "person" ? "crm.assignment.morePeople" : kind == "business" ? "crm.assignment.moreBusinesses" : "crm.assignment.moreLocations")) {
              Task { await more(kind, cursor: cursor) }
            }
          }
        }
        if choose == nil && !search.isEmpty && ready {
          ForEach(locationObject.isEmpty ? ["person", "business"] : ["person", "business", "location"], id: \.self) { kind in
            Button(inboxFormat(kind == "person" ? "crm.assignment.newPerson" : kind == "business" ? "crm.assignment.newBusiness" : "crm.assignment.newLocation", ["name": search])) { creating = kind }
          }
        }
        if choose == nil && identity["assignment"] != .null {
          Button(inboxText("crm.assignment.unlink"), role: .destructive) { Task { await assign(nil) } }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle(inboxText(choose == nil ? "crm.assignment.chooseTitle" : "crmSuggestions.someoneElse"))
      .sheet(isPresented: Binding(get: { !creating.isEmpty }, set: { if !$0 { creating = "" } })) {
        let kind = creating
        let object = kind == "location" ? locationObject : ""
        RecordsForm(api: api, scope: RecordsScope(kind: kind == "location" ? "objects" : kind == "business" ? "businesses" : "contacts",
          provider: provider, team: contact["teamId"].text, object: object), catalog: catalog, record: .null, suppliedSchema: .null,
          title: inboxFormat(kind == "person" ? "crm.assignment.newPerson" : kind == "business" ? "crm.assignment.newBusiness" : "crm.assignment.newLocation", ["name": search]),
          initial: [:], context: "assignment/" + identity.id) { recordID, objectID in
            creating = ""
            Task { await assign(["kind": kind, "provider": provider, "objectId": objectID, "recordId": recordID]) }
          }
      }
      .toolbar { Button(inboxText("close")) { dismiss() } }.disabled(busy)
      .task {
        do {
          let team = contact["teamId"].text
          let authorities = try await api.get("/api/v1/comms/crm-authorities")
          guard let authority = authorities["authorities"].items.first(where: { $0["teamId"].text == team }) else {
            throw ChatFailure(message: inboxText("crm.assignment.crmFailed"))
          }
          provider = authority["provider"].text
          catalog = try await api.get("/api/v1/comms/crm-profiles/" + inboxSegment(provider) + "/" + inboxSegment(team) + "/catalog")
          personObject = catalog["mapping"]["objects"]["person"].text
          if personObject.isEmpty && provider == "deepcrm" {
            personObject = catalog["objects"].items.first { $0["key"].text == authority["objectType"].text }?.id ?? ""
          }
          locationObject = catalog["mapping"]["objects"]["location"].text
          ready = true
        } catch { self.error = error.localizedDescription }
      }
      .task(id: [search, ready ? "ready" : ""]) {
        rows = []
        cursors = [:]
        guard ready else { return }
        do {
          try await Task.sleep(nanoseconds: 250_000_000)
          let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
          var found: [Match] = []
          if q.isEmpty {
            if !personObject.isEmpty {
              found = contact["suggestions"].items.filter { $0["kind"].text == "link" && $0["record"] != .null }
                .map { person($0["record"]) }
            }
            if choose != nil {
              let link = contact["recordLink"]
              found = []
              if link["status"].text == "ready" && link["key"]["provider"].text == provider && !personObject.isEmpty {
                found.append(Match(name: link["record"]["displayName"].text, target: ["kind": "person", "provider": provider,
                  "objectId": personObject, "recordId": link["key"]["recordId"].text]))
              }
              let business = catalog["mapping"]["objects"]["business"].text
              if !business.isEmpty && !suggestion["businessRecordId"].text.isEmpty {
                found.append(Match(name: suggestion["companyName"].text, target: ["kind": "business", "provider": provider,
                  "objectId": business, "recordId": suggestion["businessRecordId"].text]))
              }
            }
          } else {
            let args = ["query": q, "teamId": contact["teamId"].text]
            if !personObject.isEmpty {
              let people = try await api.get(inboxPath("/api/v1/comms/customers", args))
              try Task.checkCancellation()
              cursors["person"] = people["nextCursor"].text
              found += people["records"].items.map(person)
            }
            for kind in ["business", "location"] where kind == "business" || (choose == nil && !locationObject.isEmpty) {
              var criteria = args
              criteria["limit"] = "10"
              if kind == "location" { criteria["objectId"] = locationObject }
              let path = "/api/v1/comms/crm-records/" + (kind == "business" ? "businesses" : "objects")
              let page = try await api.get(inboxPath(path, criteria))
              try Task.checkCancellation()
              cursors[kind] = page["nextCursor"].text
              found += page["records"].items.map { Match(name: $0["displayName"].text, target: ["kind": kind,
                "objectId": $0["objectId"].text, "provider": $0["provider"].text, "recordId": $0.id]) }
            }
          }
          try Task.checkCancellation()
          rows = found
          error = ""
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
      }
    }
  }
  @MainActor private func more(_ kind: String, cursor: String) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    var args = ["query": search.trimmingCharacters(in: .whitespacesAndNewlines), "teamId": contact["teamId"].text, "cursor": cursor]
    var path = "/api/v1/comms/customers"
    if kind != "person" {
      path = "/api/v1/comms/crm-records/" + (kind == "business" ? "businesses" : "objects")
      args["limit"] = "10"
      if kind == "location" { args["objectId"] = locationObject }
    }
    do {
      let page = try await api.get(inboxPath(path, args))
      cursors[kind] = page["nextCursor"].text
      rows += page["records"].items.map { kind == "person" ? person($0) : Match(name: $0["displayName"].text,
        target: ["kind": kind, "objectId": $0["objectId"].text, "provider": $0["provider"].text, "recordId": $0.id]) }
    } catch { self.error = error.localizedDescription }
  }
  private func person(_ record: ChatValue) -> Match {
    Match(name: record["displayName"].text, target: ["kind": "person", "provider": record["key"]["provider"].text,
      "recordId": record["key"]["recordId"].text, "objectId": personObject])
  }
  @MainActor private func assign(_ target: [String: String]?) async {
    guard !busy, !conflict, contact["canAct"].yes, contact["teamId"].text == api.teamID else { return }
    if target != lastTarget { request = UUID(); lastTarget = target }
    busy = true
    defer { busy = false }
    let assignment = identity["assignment"]
    var expected: Any = NSNull()
    if assignment != .null {
      expected = Dictionary(uniqueKeysWithValues: ["kind", "provider", "objectId", "recordId"].map { ($0, assignment[$0].text) })
    }
    do {
      let path = "/api/v1/comms/contacts/" + inboxSegment(contact.id) + "/identities/" + inboxSegment(identity.id) + "/assignment"
      try await api.get(path, "PUT", ["requestId": request.uuidString, "expectedRevision": contact["revision"].count,
        "expectedTarget": expected, "target": target.map { $0 as Any } ?? NSNull()])
      await completed()
      dismiss()
    } catch {
      conflict = (error as? ChatFailure)?.status == 409
      self.error = error.localizedDescription
    }
  }
}
