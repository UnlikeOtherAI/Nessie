import NessieUI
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
  @State private var raw: String?
  private var text: Binding<String> {
    Binding(get: {
      // The typed text stays while it still means the value, so "1." is not rewritten to "1".
      if let raw, parsed(raw) == value { return raw }
      if case .number(let n) = value { return recordsNumber(n) }
      return value.text
    }, set: { typed in
      raw = typed
      value = parsed(typed)
    })
  }
  private func parsed(_ typed: String) -> ChatValue {
    if typed.isEmpty { return .null }
    if type == "number", let n = Double(typed.replacingOccurrences(of: ",", with: ".")), n.isFinite {
      return .number(n)
    }
    return .string(typed)
  }
  var body: some View {
    switch type {
    case "boolean":
      Picker(recordsFieldLabel(field), selection: $value) {
        Text(recordsText("fields.emptyValue")).tag(ChatValue.null)
        Text(recordsText("yes")).tag(ChatValue.flag(true))
        Text(recordsText("no")).tag(ChatValue.flag(false))
      }
    case "select":
      Picker(recordsFieldLabel(field), selection: $value) {
        if value != .null && !field["options"].items.contains(where: { $0["value"] == value }) {
          Text(recordsText("fields.unavailableChoice")).tag(value)
        }
        Text(recordsText("fields.emptyValue")).tag(ChatValue.null)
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
        if member == "country" || member == "currency" {
          RecordsCodePicker(member: member, code: memberText(member))
        } else {
          TextField(recordsMemberLabel(member), text: memberText(member))
            .keyboardType(["amount", "lat", "lng"].contains(member) ? .numbersAndPunctuation : .default)
        }
      }
    case "json" where field["config"]["schema"] == .null:
      Text(recordsReadable(value))
    case "hours":
      if value != .null { Text(recordsHoursText(value)).font(.caption) }
      RecordsHours(value: $value, label: recordsFieldLabel(field))
    case "json":
      RecordsJSON(node: field["config"]["schema"], label: field.label, value: $value)
    case "date", "datetime":
      RecordsDate(value: $value, dateOnly: type == "date", label: field.label)
    default:
      TextField(recordsPlaceholder(field["key"].text) ?? recordsFieldLabel(field), text: text,
        axis: type == "textarea" ? .vertical : .horizontal)
        .keyboardType(type == "email" ? .emailAddress : type == "phone" ? .phonePad :
          type == "url" ? .URL : ["number","decimal"].contains(type) ? .numbersAndPunctuation : .default)
    }
  }
  private func memberText(_ member: String) -> Binding<String> {
    Binding(get: {
      if case .number(let n) = value[member] { return recordsNumber(n) }
      return value[member].text
    }, set: { typed in
      var object = value.recordsObject
      if typed.isEmpty { object.removeValue(forKey: member) }
      else if ["lat", "lng"].contains(member), !typed.hasSuffix("."), let number = Double(typed), number.isFinite {
        object[member] = .number(number)
      } else { object[member] = .string(typed) }
      value = object.isEmpty ? .null : .object(object)
    })
  }
  private var members: [String] {
    if type == "currency" { return ["amount","currency"] }
    if type == "personal_name" { return ["first","last"] + (value["full"] != .null ? ["full"] : []) }
    return ["line1","line2","city","postal","region","country"] +
      (value["lat"] != .null || value["lng"] != .null ? ["lat","lng"] : [])
  }
}

/// Countries and currencies chosen by name; the CRM keeps the code.
private struct RecordsCodePicker: View {
  let member: String
  @Binding var code: String
  private var options: [(code: String, name: String)] {
    let locale = Locale.current
    let codes = member == "currency" ? Locale.commonISOCurrencyCodes
      : Locale.Region.isoRegions.filter { $0.subRegions.isEmpty && $0.identifier.count == 2 }.map(\.identifier)
    return codes.map { code in
      let name = member == "currency" ? locale.localizedString(forCurrencyCode: code)
        : locale.localizedString(forRegionCode: code)
      return (code, member == "currency" ? code + " · " + (name ?? code) : name ?? code)
    }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
  }
  var body: some View {
    let options = options
    Picker(recordsMemberLabel(member), selection: $code) {
      Text(recordsText("fields.emptyValue")).tag("")
      if !code.isEmpty && !options.contains(where: { $0.code == code }) { Text(code).tag(code) }
      ForEach(options, id: \.code) { Text($0.name).tag($0.code) }
    }.pickerStyle(.navigationLink)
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
  @State private var attempt = 0
  @State private var result: (path: String, page: ChatValue?)?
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
      ThemedList {
        Picker(recordsText("profiles.object"), selection: Binding(get: { objectID }, set: { change(object: $0, search: search) })) {
          if objects.count != 1 { Text(recordsText("profiles.chooseObject")).tag("") }
          ForEach(objects, id: \.id) { Text($0.label).tag($0.id) }
        }
        TextField(recordsText("profiles.searchRecords"), text: Binding(get: { search }, set: { change(object: objectID, search: $0) }))
        if !objectID.isEmpty {
          if let result, result.path == path {
            if let page = result.page { rows(page) }
            else { RecordsProblem(message: recordsText("assignment.searchFailed"), retry: { attempt += 1 }) }
          } else { NessieSpinner(recordsText("profiles.searchRecords")) }
        }
      }.navigationTitle(recordsText("profiles.chooseRecord"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() } }
      .task(id: [path, String(attempt)]) { await load() }
    }
  }
  @ViewBuilder private func rows(_ page: ChatValue) -> some View {
    let records = page["records"].items.filter {
      $0["provider"].text == scope.provider && $0["teamId"].text == scope.team && $0["objectId"].text == objectID &&
      $0["authorityId"] == catalog["authorityId"] && $0["authorityVersion"] == catalog["authorityVersion"]
    }
    if records.isEmpty { Text(recordsText("profiles.noMatch")) }
    ForEach(records, id: \.id) { item in
      let nameField = objects.first { $0.id == objectID }?["nameField"] ?? .null
      let name = item["redactedKeys"].items.contains(nameField) ? item.id : item.label
      Button(name) { choose(.object(["objectId":item["objectId"], "recordId":item["id"], "displayName":.string(name)])) }
    }
    RecordsPager(paging: paging, next: page["nextCursor"].text, navigate: navigate)
  }

  @MainActor private func load() async {
    result = nil
    guard !objectID.isEmpty else { return }
    let requested = path
    do {
      try await Task.sleep(for: .milliseconds(180))
      let page = try await api.get(requested, forceNetwork: attempt > 0)
      try Task.checkCancellation()
      let statuses = page["scopes"].items.map { $0["status"].text }
      result = (requested, RecordsAddress.pickerReady(statuses) ? page : nil)
    } catch { if !Task.isCancelled { result = (requested, nil) } }
  }
}
