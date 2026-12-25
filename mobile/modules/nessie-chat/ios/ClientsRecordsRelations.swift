import SwiftUI

private struct RecordsRelation: Identifiable {
  let relation: ChatValue
  let direction: String
  var id: String { relation.id + ":" + direction }
  var target: String { relation[direction == "from" ? "toObjectId" : "fromObjectId"].text }
}

struct RecordsRelations: View {
  let api: ChatAPI
  let scope: RecordsScope
  let schema: ChatValue
  let catalog: ChatValue
  let record: ChatValue
  let section: String
  let role: String
  let address: RecordsAddress
  let navigate: (String) -> Void
  @State private var target: ChatValue = .null
  @State private var picker = false
  @State private var createRole: String?
  @State private var page: ChatValue = .null
  private var paging: RecordsPaging {
    let identity = [scope.object,record.id,chosen?.id ?? "","false"].joined(separator: ":")
    return RecordsPaging(address: address, prefix: "related_", scope: identity)
  }
  @State private var result: ChatValue = .null
  @State private var busy = false
  @State private var error = ""
  private var base: String {
    scope.profile + "/objects/" + recordsSegment(scope.object) + "/records/" + recordsSegment(record.id) + "/relations"
  }
  private func mapped(_ role: String, _ id: String) -> Bool {
    catalog["mapping"]["relations"][role].items.contains(.string(id))
  }
  private var roles: [String] {
    switch section {
    case "structure": return role == "business" ? ["legal_parent"] : ["physical_parent","owned_by","operated_by"]
    case "locations": return ["owned_by","operated_by"]
    case "people": return [role == "business" ? "affiliation_business" : "affiliation_location"]
    case "affiliations": return ["affiliation_person"]
    default: return []
    }
  }
  // The web's relationshipChoices: a section also offers any relationship whose other end is a person.
  private var sectionTarget: String {
    section == "people" ? catalog["mapping"]["objects"]["person"].text : ""
  }
  private var choices: [RecordsRelation] {
    let all = catalog["relations"].items.flatMap { r in
      ["from","to"].compactMap { direction -> RecordsRelation? in
        let current = r[direction == "from" ? "fromObjectId" : "toObjectId"]
        guard current == .null || current.text == scope.object else { return nil }
        let choice = RecordsRelation(relation: r, direction: direction)
        let inRole = roles.isEmpty || roles.contains { mapped($0, r.id) }
        return inRole || (!sectionTarget.isEmpty && choice.target == sectionTarget) ? choice : nil
      }
    }
    if sectionTarget.isEmpty { return all }
    return all.filter { $0.target == sectionTarget } + all.filter { $0.target != sectionTarget }
  }
  private func preview(_ choice: RecordsRelation) -> String {
    let selfLink = choice.relation["fromObjectId"] == choice.relation["toObjectId"]
    let current = selfLink
      ? recordsText("profiles.currentRecord").replacingOccurrences(of: "{{name}}", with: record.label) : record.label
    let other = target.label.isEmpty ? recordsText("profiles.linkedRecord") : target.label
    return recordsText("profiles.linkPreview")
      .replacingOccurrences(of: "{{from}}", with: choice.direction == "from" ? current : other)
      .replacingOccurrences(of: "{{label}}", with: choice.relation.label)
      .replacingOccurrences(of: "{{to}}", with: choice.direction == "from" ? other : current)
  }
  private func objectLabel(_ id: String) -> String {
    catalog["objects"].items.first { $0.id == id }?.label ?? recordsText("profiles.unknownRecordType")
  }
  private var chosen: RecordsRelation? {
    choices.first { $0.id == address["relationship"] } ?? choices.first
  }
  private var field: ChatValue {
    schema["fields"].items.first { $0["relationId"].text == chosen?.relation.id ||
      $0["relationIds"].items.contains(.string(chosen?.relation.id ?? "")) } ?? .null
  }
  private func replacement(_ id: String) -> String? {
    if mapped("legal_parent",id) || mapped("physical_parent",id) { return "replace_parent" }
    return mapped("current_turnover",id) ? "replace_reference" : nil
  }
  private var editable: Bool {
    guard let c = chosen, catalog["capabilities"]["associationWrite"]["state"].text == "ready",
      c.target.isEmpty || catalog["objects"].items.contains(where: { $0.id == c.target }) else { return false }
    let id = c.relation.id
    if ["affiliation_person","affiliation_business","affiliation_location","observation_entity"].contains(where: { mapped($0,id) }) { return false }
    if replacement(id) != nil && c.direction == "to" { return false }
    return !record["redactedKeys"].items.contains(field["key"]) &&
      (!field["readOnly"].yes || field["config"]["nativeRelationWritable"].yes || replacement(id) != nil)
  }
  private var pagePath: String {
    recordsURL(base, ["relationId":chosen?.relation.id ?? "", "relationDirection":chosen?.direction ?? "from",
      "history":"false", "cursor":paging.cursor, "limit":String(paging.limit)])
  }
  private var creations: [String] {
    let all: [String]
    switch role {
    case "person","location": all = ["affiliation","address","financial_observation","social"]
    case "business": all = ["location","affiliation","address","financial_observation","social"]
    default: all = []
    }
    return all.filter {
      !catalog["mapping"]["objects"][$0].text.isEmpty && (section == "relationships" ||
        ($0 == "affiliation" && ["affiliations","people"].contains(section)) ||
        ($0 == "location" && section == "locations"))
    }
  }
  var body: some View {
    ForEach(creations, id: \.self) { item in
      Button(recordsText("profiles.add." + item)) { createRole = item }
    }
    Section {
      if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
      if result != .null {
        RecordsOutcome(result: result, confirm: { await change("continue", reference: .null) }, cancel: { result = .null })
      }
      if let chosen {
        Picker(recordsText("profiles.relationship"), selection: Binding(get: { chosen.id }, set: { navigate(paging.filtering(["relationship":$0])) })) {
          ForEach(choices) { c in
            Text(c.relation.label + " · " + recordsText(c.direction == "from" ? "profiles.outgoing" : "profiles.incoming")).tag(c.id)
          }
        }
        if !chosen.target.isEmpty && !catalog["objects"].items.contains(where: { $0.id == chosen.target }) {
          Text(recordsText("profiles.missingRelationshipType")).font(.footnote)
        }
        if page == .null && error.isEmpty { ProgressView() }
        else if page["records"].items.isEmpty { Text(recordsText("profiles.noRelatedRecords")) }
        ForEach(page["records"].items, id: \.self) { ref in
          HStack {
            VStack(alignment: .leading) {
              Button(ref.label) { navigate(scope.detail(ref["objectId"].text,ref["recordId"].text)) }
              if chosen.target.isEmpty {
                Text(objectLabel(ref["objectId"].text)).font(.caption).foregroundStyle(.secondary)
              }
            }
            Spacer()
            if editable {
              Button(recordsText("profiles.unlink"), role: .destructive) {
                Task { await change("unlink", reference: ref) }
              }.disabled(result != .null)
            }
          }.buttonStyle(.borderless)
        }
        if editable && !page["records"].items.isEmpty {
          Text(recordsText("profiles.unlinkHelp")).font(.footnote).foregroundStyle(.secondary)
        }
        RecordsPager(paging: paging, next: page["nextCursor"].text, navigate: navigate)
        if editable && result == .null {
          Button(target.label.isEmpty ? recordsText("profiles.chooseRecord") : target.label) { picker = true }
          if target != .null {
            let old = record["values"][field["key"].text]["recordId"].text
            let operation = old.isEmpty ? "link" : replacement(chosen.relation.id) ?? "link"
            let displaced = record["values"][field["key"].text]
            if operation.hasPrefix("replace_") {
              Text(recordsText("profiles.replaceParentPreview")
                .replacingOccurrences(of:"{{previous}}",with:displaced.label)
                .replacingOccurrences(of:"{{next}}",with:target.label))
            }
            Text(preview(chosen))
            Button(recordsText(operation == "replace_parent" ? "profiles.replaceParent" :
              operation == "replace_reference" ? "profiles.replaceTurnover" : "profiles.link")) {
              Task { await change(operation, reference: target) }
            }
          }
        }
      } else { Text(recordsText("profiles.noRelatedRecords")) }
    }
    .disabled(busy)
    .sheet(isPresented: $picker) {
      RecordsPicker(api: api, scope: scope, catalog: catalog,
        allowed: chosen.flatMap { $0.target.isEmpty ? nil : [$0.target] } ?? catalog["objects"].items.map(\.id)) {
          target = $0; picker = false
        }
    }
    .sheet(isPresented: Binding(get: { createRole != nil }, set: { if !$0 { createRole = nil } })) {
      if let item = createRole {
        let key = item == "location" ? "nessie_owned_by" : item == "affiliation" ? role : "entity"
        let ref = ChatValue.object(["objectId":schema["objectId"], "recordId":record["id"], "displayName":record["displayName"]])
        RecordsForm(api: api, scope: scope.forObject(catalog["mapping"]["objects"][item].text), catalog: catalog,
          record: .null, suppliedSchema: .null, title: recordsText("profiles.add." + item),
          initial: [key:item == "location" ? .array([ref]) : ref], context: "\(scope.object)/\(record.id)/\(item)/\(key)") { id, object in
            createRole = nil; navigate(scope.detail(object,id))
          }
      }
    }
    .onChange(of: chosen?.id) { _, _ in target = .null; picker = false }
    .task(id: pagePath) { await load() }
  }
  @MainActor private func load() async {
    error = ""; page = .null
    do {
      let pending = try await api.get(base + "/pending")
      let p: ChatValue
      if chosen != nil { p = try await api.get(pagePath) } else { p = .null }
      try Task.checkCancellation()
      result = pending
      page = p
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
  @MainActor private func change(_ operation: String, reference: ChatValue) async {
    guard !busy, let c = chosen else { return }
    busy = true
    defer { busy = false }
    error = ""
    do {
      let response: ChatValue
      if operation == "continue" {
        response = try await api.get(base + "/continue","POST",["continuation":result["continuation"].text,"confirmed":true])
      } else {
        var body: [String: Any] = ["authorityVersion":catalog["authorityVersion"].text,"schemaVersion":catalog["schemaVersion"].text,
          "direction":c.direction,"relationId":c.relation.id,"operation":operation,"targetObjectId":reference["objectId"].text,
          "targetRecordId":reference["recordId"].text,"confirmed":true]
        if operation.hasPrefix("replace_") { body["displacedRecordId"] = record["values"][field["key"].text]["recordId"].text }
        response = try await api.get(base, "POST", body)
      }
      if response["state"].text == "done" { target = .null; await load() }
      else { result = response }
    } catch { self.error = recordsError(error) }
  }
}
