import SwiftUI

struct RecordsField: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let field: ChatValue
  @Binding var value: ChatValue

  var body: some View {
    if field["multiple"].yes {
      ForEach(value.items.indices, id: \.self) { i in
        RecordsScalar(api: api, scope: scope, catalog: catalog, field: field, pickerID: "\(field["key"].text):\(i)", value: Binding(
          get: { value.items.indices.contains(i) ? value.items[i] : .null },
          set: { replacement in
            var items = value.items
            if items.indices.contains(i) { items[i] = replacement; value = .array(items) }
          }))
        Button(recordsText("fields.remove"), role: .destructive) {
          var items = value.items
          if items.indices.contains(i) { items.remove(at: i); value = .array(items) }
        }
      }
      Button(recordsText("fields.addAnother")) { value = .array(value.items + [.null]) }
    } else {
      RecordsScalar(api: api, scope: scope, catalog: catalog, field: field, pickerID: field["key"].text, value: $value)
    }
  }
}

private struct RecordsScalar: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let field: ChatValue
  let pickerID: String
  @Binding var value: ChatValue
  @State private var picking = false
  private var type: String { field["type"].text }
  private var text: Binding<String> {
    Binding(get: {
      if case .number(let n) = value { return NSNumber(value: n).stringValue }
      return value.text
    }, set: { raw in
      if raw.isEmpty { value = .null }
      else if type == "number", let n = Double(raw), n.isFinite { value = .number(n) }
      else { value = .string(raw) }
    })
  }
  var body: some View {
    switch type {
    case "boolean":
      Picker(field.label, selection: $value) {
        Text("—").tag(ChatValue.null)
        Text(recordsText("yes")).tag(ChatValue.flag(true))
        Text(recordsText("no")).tag(ChatValue.flag(false))
      }
    case "select":
      Picker(field.label, selection: $value) {
        Text("—").tag(ChatValue.null)
        ForEach(field["options"].items, id: \.self) { option in
          Text(option.label).tag(option["value"])
        }
      }
    case "reference":
      Button(value.label.isEmpty ? recordsText("profiles.chooseRecord") : value.label) { picking = true }
        .sheet(isPresented: $picking) {
          RecordsPicker(api: api, scope: scope, catalog: catalog,
            pickerID: pickerID, allowed: field["targetObjectIds"].items.map(\.text)) { reference in
            value = reference
            picking = false
          }
        }
      if value != .null { Button(recordsText("profiles.clear")) { value = .null } }
    case "currency", "personal_name", "location":
      ForEach(members, id: \.self) { member in
        TextField(recordsText("profiles.members." + member), text: Binding(get: {
          value[member] == .null ? "" : value[member].recordsDisplay
        }, set: { s in
          var object = value.recordsObject
          if s.isEmpty { object.removeValue(forKey: member) }
          else if ["lat","lng"].contains(member), let number = Double(s), number.isFinite { object[member] = .number(number) }
          else { object[member] = .string(s) }
          value = object.isEmpty ? .null : .object(object)
        }))
      }
    case "json" where field["config"]["schema"] == .null:
      Text(value.recordsDisplay)
    case "hours":
      RecordsHours(value: $value, label: field.label)
    case "json":
      RecordsJSON(node: field["config"]["schema"], label: field.label, value: $value)
    case "date", "datetime":
      RecordsDate(value: $value, dateOnly: type == "date", label: field.label)
    default:
      TextField(field.label, text: text, axis: type == "textarea" ? .vertical : .horizontal)
        .keyboardType(type == "email" ? .emailAddress : type == "phone" ? .phonePad :
          type == "url" ? .URL : ["number","decimal"].contains(type) ? .numbersAndPunctuation : .default)
    }
  }
  private var members: [String] {
    if type == "currency" { return ["amount","currency"] }
    if type == "personal_name" { return ["first","last"] + (value["full"] != .null ? ["full"] : []) }
    return ["line1","line2","city","postal","region","country"] +
      (value["lat"] != .null || value["lng"] != .null ? ["lat","lng"] : [])
  }
}

struct RecordsDate: View {
  @Binding var value: ChatValue
  let dateOnly: Bool
  let label: String
  private var formatter: DateFormatter {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f
  }
  var body: some View {
    if value == .null {
      Button(label) { assign(Date()) }
    } else {
      DatePicker(label, selection: Binding(get: {
        if dateOnly { return formatter.date(from: String(value.text.prefix(10))) ?? Date() }
        return (try? Date(value.text, strategy: .iso8601)) ?? Date()
      }, set: assign), displayedComponents: dateOnly ? [.date] : [.date,.hourAndMinute])
      Button(recordsText("profiles.clear")) { value = .null }
    }
  }
  func assign(_ date: Date) {
    value = .string(dateOnly ? formatter.string(from: date) : date.ISO8601Format())
  }
}

struct RecordsPicker: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  var pickerID = "relationship"
  let allowed: [String]
  let choose: (ChatValue) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.recordsNavigation) private var navigation
  // Also used by creation forms hosted outside the Clients record routes.
  @State private var localRoute = "/"
  @State private var page: ChatValue = .null
  @State private var error = ""
  private var address: RecordsAddress { navigation?.address ?? RecordsAddress(localRoute) }
  private var objects: [ChatValue] { catalog["objects"].items.filter { allowed.contains($0.id) } }
  private func pickerScope(_ object: String, _ search: String) -> String {
    [scope.team,pickerID,object,search].joined(separator: ":")
  }
  private var saved: (object: String, search: String)? {
    let saved = address["reference_scope"]
    // Match an allowed object in this field's own scope before accepting its cursor.
    for id in objects.map(\.id).sorted(by: { $0.count > $1.count }) + [""] {
      let prefix = pickerScope(id, "")
      if saved.hasPrefix(prefix) { return (id,String(saved.dropFirst(prefix.count))) }
    }
    return nil
  }
  private var objectID: String { saved?.object ?? (objects.count == 1 ? objects[0].id : "") }
  private var search: String { saved?.search ?? "" }
  private var paging: RecordsPaging {
    RecordsPaging(address: address, prefix: "reference_", scope: pickerScope(objectID, search))
  }
  private func navigate(_ route: String) {
    if let navigation { navigation.navigate(route) }
    else { localRoute = route }
  }
  private func change(object: String, search: String) {
    navigate(paging.filtering(["reference_scope":pickerScope(object, search)]))
  }
  private var path: String {
    recordsURL("/api/v1/comms/crm-records/objects", ["teamId":scope.team,"objectId":objectID,
      "query":search,"cursor":paging.cursor,"limit":String(paging.limit)])
  }
  var body: some View {
    NavigationStack {
      List {
        Picker(recordsText("profiles.object"), selection: Binding(get: { objectID }, set: { change(object: $0, search: search) })) {
          if objects.count != 1 { Text(recordsText("profiles.chooseObject")).tag("") }
          ForEach(objects, id: \.id) { Text($0.label).tag($0.id) }
        }
        TextField(recordsText("profiles.searchRecords"), text: Binding(get: { search }, set: { change(object: objectID, search: $0) }))
        if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
        else if page == .null && !objectID.isEmpty { ProgressView() }
        else if page["records"].items.isEmpty { Text(recordsText("profiles.noMatch")) }
        ForEach(page["records"].items.filter {
          $0["provider"].text == scope.provider && $0["teamId"].text == scope.team && $0["objectId"].text == objectID &&
          $0["authorityId"] == catalog["authorityId"] && $0["authorityVersion"] == catalog["authorityVersion"]
        }, id: \.id) { item in
          let nameField = objects.first { $0.id == objectID }?["nameField"] ?? .null
          let name = item["redactedKeys"].items.contains(nameField) ? item.id : item.label
          Button(name) { choose(.object(["objectId":item["objectId"], "recordId":item["id"], "displayName":.string(name)])) }
        }
        RecordsPager(paging: paging, next: page["nextCursor"].text, navigate: navigate)
      }.navigationTitle(recordsText("profiles.chooseRecord"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() } }
      .task(id: path) { await load() }
    }
  }
  @MainActor private func load() async {
    page = .null; error = ""
    guard !objectID.isEmpty else { return }
    do {
      try await Task.sleep(for: .milliseconds(180))
      let result = try await api.get(path)
      try Task.checkCancellation()
      page = result
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}
