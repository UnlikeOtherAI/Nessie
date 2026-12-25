import SwiftUI

struct WorkSuggestions: View {
  let api: ChatAPI
  let path: String
  let route: WorkRoute
  let team: String
  let navigate: (String) -> Void
  var preloaded: ChatValue? = nil
  var onChanged: (() -> Void)? = nil
  @State private var revision = 0
  @State private var dismissing: Task<Void, Never>?
  @State private var failed = false

  var body: some View {
    Group {
      if let preloaded, revision == 0 {
        suggestionsContent(preloaded)
      } else {
        WorkRead(api: api, path: path, errorKey: "suggestions.loadFailed") { value in
          suggestionsContent(value)
        }.id(revision)
      }
    }.onDisappear { dismissing?.cancel(); dismissing = nil }
  }

  @ViewBuilder private func suggestionsContent(_ value: ChatValue) -> some View {
    let rows = value["rows"].items
    let review = route.value("review")
    if !review.isEmpty {
      Section(workText("merge.title")) {
        if let suggestion = rows.first(where: { $0.id == review }), suggestion["other"] != .null {
          WorkMerge(api: api, suggestion: suggestion) { pendingCRM in
            revision += 1
            onChanged?()
            if let pendingCRM { navigate("/comms/customers/" + workSegment(pendingCRM)) }
            else { navigate(route.updating(["review":""])) }
          }.id(review)
        } else { Text(workText("merge.gone")) }
        Button(workText("common.back")) { navigate(route.updating(["review":""])) }
      }
    } else if value["total"].count > 0 {
      Section(workText("suggestions.cardTitle", ["count":String(value["total"].count)])) {
        ForEach(rows, id: \.id) { suggestion in
          let merge = suggestion["kind"].text == "merge"
          VStack(alignment: .leading, spacing: 6) {
            Text(workText(merge ? "suggestions.group" : "suggestions.groupLink", [
              "a":suggestion["contact"].label, "b":merge ? suggestion["other"].label : suggestion["record"].label]))
            WorkEvidence(suggestion: suggestion)
            HStack {
              Button(workText("suggestions.review")) {
                if merge { navigate(route.updating(["review":suggestion.id])) }
                else { navigate("/comms/customers/" + workSegment(suggestion["contact"].id) + "?link=1") }
              }
              Spacer()
              Button(workText(merge ? "suggestions.notSame" : "suggestions.notThem")) { dismissRow(suggestion.id) }
            }.buttonStyle(.borderless).disabled(!suggestion["canAct"].yes || dismissing != nil)
          }
        }
        if failed { Text(workText("suggestions.answerFailed")).foregroundStyle(.red) }
        WorkPager(page: value["page"].count, count: value["pageCount"].count) { navigate(route.updating(["suggestionPage":String($0)])) }
        Button(workText("suggestions.viewAll")) { navigate(WorkRoute("/comms/customers").updating(["view":"suggestions","team":team])) }
      }
    }
  }

  private func dismissRow(_ id: String) {
    guard dismissing == nil else { return }
    failed = false
    dismissing = Task { @MainActor in
      defer { dismissing = nil }
      do {
        try await api.get("/api/v1/comms/contact-suggestions/" + workSegment(id) + "/dismiss", "POST", ["dismiss":true])
        if api.isActive && !Task.isCancelled { revision += 1; onChanged?() }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}

private struct WorkEvidence: View {
  let suggestion: ChatValue
  var body: some View {
    ForEach(suggestion["evidence"].items, id: \.self) { evidence in
      let kind = evidence["kind"].text
      Text(workText("suggestions.evidence." + kind, ["agent":workText("suggestions.anAgent")])).font(.caption)
      if !evidence["reason"].text.isEmpty { Text(evidence["reason"].text).font(.caption) }
    }
  }
}

private struct WorkMerge: View {
  let api: ChatAPI
  let suggestion: ChatValue
  let finished: (String?) -> Void
  @State private var chosen = ""
  @State private var record = "survivor"
  @State private var mergeRecords: Bool?
  @State private var saving: Task<Void, Never>?
  @State private var failed = false
  @State private var revision = 0

  var body: some View {
    let base = "/api/v1/comms/contacts/"
    WorkRead(api: api, path: base + workSegment(suggestion["contact"].id), errorKey: "merge.loadFailed") { first in
      WorkRead(api: api, path: base + workSegment(suggestion["other"].id), errorKey: "merge.loadFailed") { second in
        if first["status"].text == "ready" && second["status"].text == "ready" {
          choices(first["contact"], second["contact"])
        } else { Text(workText("merge.alreadyMerged")) }
      }
    }.id(revision)
    .onDisappear { saving?.cancel(); saving = nil }
    if failed {
      Text(workText("merge.failed")).foregroundStyle(.red)
      Button(workText("common.retry")) {
        chosen = ""; record = "survivor"; mergeRecords = nil; failed = false; revision += 1
      }
    }
  }

  @ViewBuilder private func choices(_ a: ChatValue, _ b: ChatValue) -> some View {
    let linkedA = a["recordLink"] != .null
    let linkedB = b["recordLink"] != .null
    let firstSeen: (ChatValue) -> String = { contact in
      (contact["identities"].items.map { $0["firstSeenAt"].text } + [contact["lastSeenAt"].text]).min() ?? ""
    }
    let initial = linkedA != linkedB ? (linkedA ? a : b) : (firstSeen(a) <= firstSeen(b) ? a : b)
    let survivor = (chosen.isEmpty ? initial.id : chosen) == a.id ? a : b
    let other = survivor.id == a.id ? b : a
    let left = survivor["recordLink"]["key"]
    let right = other["recordLink"]["key"]
    let conflict = linkedA && linkedB && left["provider"] == right["provider"] && left["teamId"] == right["teamId"] && left["recordId"] != right["recordId"]
    let deep = left["provider"].text == "deepcrm"
    Text(workText("merge.description"))
    WorkEvidence(suggestion: suggestion)
    ForEach([a,b], id: \.id) { contact in
      VStack(alignment: .leading) {
        Text(contact.label).font(.headline)
        ForEach(contact["channels"].items, id: \.self) { channel in
          Text(contactsChannelKey(channel)).font(.caption)
        }
      }
    }
    Picker(workText("merge.keepContact"), selection: Binding(get: { survivor.id }, set: { chosen = $0 })) {
      ForEach([a,b], id: \.id) { Text($0.label).tag($0.id) }
    }
    if conflict {
      Picker(workText("merge.keepRecord"), selection: $record) {
        Text(survivor["recordLink"]["record"].label.isEmpty ? survivor.label : survivor["recordLink"]["record"].label).tag("survivor")
        Text(other["recordLink"]["record"].label.isEmpty ? other.label : other["recordLink"]["record"].label).tag("merged")
      }
      Toggle(workText(deep ? "merge.deepCrm" : "merge.hubSpot"), isOn: Binding(get: { mergeRecords ?? deep }, set: { mergeRecords = $0 }))
    }
    if a["canAct"].yes && b["canAct"].yes {
      Button(workText("merge.submit")) {
        var body: [String: Any] = ["mergedContactId":other.id, "survivorRevision":survivor["revision"].count,
          "mergedRevision":other["revision"].count, "suggestionId":suggestion.id]
        if conflict { body["crm"] = ["keepRecordOf":record, "mergeRecords":mergeRecords ?? deep] as [String: Any] }
        submit(survivor.id, body)
      }.disabled(saving != nil || failed)
    } else { Text(workText("merge.forbidden")) }
  }

  private func submit(_ id: String, _ body: [String: Any]) {
    guard saving == nil else { return }
    saving = Task { @MainActor in
      defer { saving = nil }
      do {
        let result = try await api.get("/api/v1/comms/contacts/" + workSegment(id) + "/merge", "POST", body)
        guard api.isActive, !Task.isCancelled else { return }
        let pending = ["approval_required", "failed", "denied"].contains(result["crm"]["state"].text)
        finished(pending ? id : nil)
      } catch {
        guard api.isActive, !Task.isCancelled else { return }
        if let failure = error as? ChatFailure, failure.details["survivorId"].text == id {
          if failure.code == "CRM_APPROVAL_REQUIRED" { finished(id); return }
          if failure.code == "CONTACT_MERGED" { finished(nil); return }
        }
        failed = true
      }
    }
  }
}
