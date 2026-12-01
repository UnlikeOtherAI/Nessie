import SwiftUI

struct RecordsEndAffiliation: View {
  let api: ChatAPI
  let scope: RecordsScope
  let schema: ChatValue
  let record: ChatValue
  let refresh: () -> Void
  @State private var date: ChatValue = .null
  @State private var busy = false
  @State private var error = ""
  @State private var outcome: ChatValue = .null

  var body: some View {
    DisclosureGroup(recordsText("profiles.endAffiliation")) {
      RecordsDate(value: $date,dateOnly: true,label: recordsText("profiles.endDate")).disabled(outcome != .null)
      if !error.isEmpty { Text(error) }
      if outcome != .null {
        RecordsOutcome(result:outcome, confirm:{ await save(confirm:true) },cancel:{ outcome = .null })
      } else {
        Button(recordsText("profiles.endAffiliation")) { Task { await save(confirm:false) } }.disabled(date == .null)
      }
    }.disabled(busy)
  }
  @MainActor private func save(confirm: Bool) async {
    guard !busy else { return }
    if !record["redactedKeys"].items.contains(.string("start_date")),
      date.text < String(record["values"]["start_date"].text.prefix(10)) {
      error = recordsText("profiles.endDateBeforeStart")
      return
    }
    busy = true; error = ""
    defer { busy = false }
    do {
      if confirm {
        outcome = try await api.get(scope.base + "/continue","POST",["continuation":outcome["continuation"].text,"confirmed":true])
      } else {
        outcome = try await api.get(scope.base + "/records/" + recordsSegment(record.id),"PATCH",[
          "authorityVersion":schema["authorityVersion"].text,"schemaVersion":schema["schemaVersion"].text,
          "version":record["version"].recordsJSON,"values":["end_date":date.text]])
      }
      if outcome["state"].text == "done" { refresh() }
    } catch { self.error = recordsError(error) }
  }
}
