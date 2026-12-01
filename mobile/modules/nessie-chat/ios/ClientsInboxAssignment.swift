import SwiftUI

struct ClientsInboxAssignment: View {
  let api: ChatAPI
  let contact: ChatValue
  let identity: ChatValue
  let completed: () async -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @State private var personObject = ""
  @State private var locationObject = ""
  @State private var rows: [Match] = []
  @State private var error = ""
  @State private var ready = false
  @State private var busy = false
  @State private var request = UUID()

  private struct Match: Hashable {
    var name: String
    var target: [String: String]
  }

  var body: some View {
    NavigationStack {
      List {
        Text(identity["senderKey"].text).font(.headline)
        if !identity["assignment"]["label"].text.isEmpty { Text(identity["assignment"]["label"].text) }
        TextField(inboxText("crm.assignment.search"), text: $search)
        if !ready && error.isEmpty { ProgressView() }
        if !search.isEmpty && rows.isEmpty && ready { Text(inboxText("crm.assignment.noResults")).font(.caption) }
        ForEach(rows, id: \.self) { row in
          Button {
            Task { await assign(row.target) }
          } label: {
            VStack(alignment: .leading) {
              Text(row.name)
              Text(inboxText("crm.assignment." + (row.target["kind"] ?? "person"))).font(.caption)
            }
          }
        }
        if identity["assignment"] != .null {
          Button(inboxText("crm.assignment.unlink"), role: .destructive) { Task { await assign(nil) } }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle(inboxText("crm.assignment.chooseTitle"))
      .toolbar { Button(inboxText("close")) { dismiss() } }.disabled(busy)
      .task {
        do {
          let team = contact["teamId"].text
          let authorities = try await api.get("/api/comms/crm-authorities")
          guard let authority = authorities["authorities"].items.first(where: { $0["teamId"].text == team }) else {
            throw ChatFailure(message: inboxText("crm.assignment.crmFailed"))
          }
          let provider = authority["provider"].text
          let catalog = try await api.get("/api/comms/crm-profiles/" + inboxSegment(provider) + "/" + inboxSegment(team) + "/catalog")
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
          } else {
            let args = ["query": q, "teamId": contact["teamId"].text]
            if !personObject.isEmpty {
              let people = try await api.get(inboxPath("/api/comms/customers", args))
              found += people["records"].items.map(person)
            }
            for kind in ["business", "location"] where kind == "business" || !locationObject.isEmpty {
              var criteria = args
              criteria["limit"] = "10"
              if kind == "location" { criteria["objectId"] = locationObject }
              let path = "/api/comms/crm-records/" + (kind == "business" ? "businesses" : "objects")
              let page = try await api.get(inboxPath(path, criteria))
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
  private func person(_ record: ChatValue) -> Match {
    Match(name: record["displayName"].text, target: ["kind": "person", "provider": record["key"]["provider"].text,
      "recordId": record["key"]["recordId"].text, "objectId": personObject])
  }
  @MainActor private func assign(_ target: [String: String]?) async {
    guard !busy, contact["canAct"].yes else { return }
    busy = true
    defer { busy = false }
    let assignment = identity["assignment"]
    var expected: Any = NSNull()
    if assignment != .null {
      expected = Dictionary(uniqueKeysWithValues: ["kind", "provider", "objectId", "recordId"].map { ($0, assignment[$0].text) })
    }
    do {
      let path = "/api/comms/contacts/" + inboxSegment(contact.id) + "/identities/" + inboxSegment(identity.id) + "/assignment"
      try await api.get(path, "PUT", ["requestId": request.uuidString, "expectedRevision": contact["revision"].count,
        "expectedTarget": expected, "target": target.map { $0 as Any } ?? NSNull()])
      await completed()
      dismiss()
    } catch { self.error = error.localizedDescription }
  }
}
