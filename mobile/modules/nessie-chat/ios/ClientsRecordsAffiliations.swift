import SwiftUI

struct RecordsAffiliations: View {
  let api: ChatAPI
  let scope: RecordsScope
  let record: ChatValue
  let catalog: ChatValue
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var incomplete = false
  @State private var loading = true
  @State private var error = ""
  @State private var creating = false
  private var object: String { catalog["mapping"]["objects"]["affiliation"].text }
  private func visible(_ row: ChatValue, _ key: String) -> ChatValue {
    row["redactedKeys"].items.contains(.string(key)) ? .null : row["values"][key]
  }
  private func group(_ row: ChatValue) -> String {
    if ["start_date","end_date"].contains(where: { row["redactedKeys"].items.contains(.string($0)) }) { return "unknown" }
    let fmt = DateFormatter()
    fmt.locale = Locale(identifier:"en_US_POSIX")
    fmt.dateFormat = "yyyy-MM-dd"
    let today = fmt.string(from:Date())
    let end = visible(row,"end_date").text
    if !end.isEmpty && end < today { return "past" }
    return visible(row,"start_date").text > today ? "upcoming" : "current"
  }
  var body: some View {
    Section {
      Button(recordsText("profiles.add.affiliation")) { creating = true }
      if loading { ProgressView() }
      if !error.isEmpty || incomplete {
        RecordsProblem(message: error.isEmpty ? recordsText("profiles.affiliationHistory.incomplete") : error, retry: { await load() })
      }
      if !loading && error.isEmpty && rows.isEmpty { Text(recordsText("profiles.affiliationHistory.empty")) }
      ForEach(["current","upcoming","past","unknown"],id: \.self) { key in
        let entries = rows.filter { group($0) == key }
        if !entries.isEmpty {
          Text(recordsText("profiles.affiliationHistory." + key)).font(.headline)
          ForEach(entries,id: \.id) { row in
            let place = ["business","location"].map { visible(row,$0).label }.filter { !$0.isEmpty }.joined(separator:" · ")
            Button { navigate(scope.detail(object,row.id)) } label: {
              VStack(alignment:.leading) {
                Text(place.isEmpty ? row.label : place)
                Text(["title","role","start_date","end_date"].map { visible(row,$0).text }
                  .filter { !$0.isEmpty }.joined(separator:" · ")).foregroundStyle(.secondary)
              }
            }
          }
        }
      }
    }.task { await load() }
    .sheet(isPresented:$creating) {
      let person = ChatValue.object(["objectId":.string(scope.object),"recordId":record["id"],"displayName":record["displayName"]])
      RecordsForm(api:api,scope:scope.forObject(object),catalog:catalog,record:.null,suppliedSchema:.null,
        title:recordsText("profiles.add.affiliation"), initial:["person":person],
        context:"\(scope.object)/\(record.id)/affiliation/person") { id, object in
          creating = false
          navigate(scope.detail(object,id))
        }
    }
  }
  @MainActor private func load() async {
    loading = true; incomplete = false; error = ""
    defer { loading = false }
    do {
      var ids = Set<String>()
      let path = scope.profile + "/objects/" + recordsSegment(scope.object) + "/records/" + recordsSegment(record.id) + "/relations"
      for id in catalog["mapping"]["relations"]["affiliation_person"].items.map(\.text) {
        guard let r = catalog["relations"].items.first(where: { $0.id == id }) else {
          throw ChatFailure(message: recordsText("profiles.affiliationHistory.incomplete"))
        }
        var cursor = ""
        for _ in 0..<20 {
          let p = try await api.get(recordsURL(path,["relationId":id,"limit":"100","cursor":cursor,
            "relationDirection":r["fromObjectId"].text == scope.object ? "from" : "to"]))
          for ref in p["records"].items {
            guard ref["objectId"].text == object else { throw ChatFailure(message: recordsText("profiles.affiliationHistory.incomplete")) }
            ids.insert(ref["recordId"].text)
          }
          guard ids.count <= 500 else { throw ChatFailure(message: recordsText("profiles.affiliationHistory.incomplete")) }
          cursor = p["nextCursor"].text
          if cursor.isEmpty { break }
        }
        if !cursor.isEmpty { incomplete = true }
      }
      var found: [ChatValue] = []
      for id in ids {
        try Task.checkCancellation()
        do {
          let row = try await api.get(scope.forObject(object).base + "/records/" + recordsSegment(id))["record"]
          let person = visible(row,"person")
          if person["recordId"].text == record.id && person["objectId"].text == scope.object { found.append(row) }
        } catch { incomplete = true }
      }
      rows = found.sorted { visible($0,"start_date").text > visible($1,"start_date").text }
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}
