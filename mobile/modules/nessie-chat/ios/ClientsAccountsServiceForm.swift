import SwiftUI

struct AccountsServiceField: Identifiable {
  let id = UUID()
  var name: String
  var type: String
  var required: Bool
  var options: String
  var length: Int

  init(_ value: ChatValue = .null) {
    name = value["name"].text
    type = value == .null ? "text" : value["type"].text
    required = value == .null || value["required"].yes
    options = value["options"].items.map(\.text).joined(separator: "\n")
    length = value["maxLength"] == .null ? 200 : value["maxLength"].count
  }
  var payload: [String: Any] {
    var data: [String: Any] = ["name": name, "type": type, "required": required]
    if type == "text" { data["maxLength"] = length }
    if type == "enum" { data["options"] = options.components(separatedBy: .newlines).filter { !$0.isEmpty } }
    return data
  }
}

struct AccountsServiceFields: View {
  @Binding var fields: [AccountsServiceField]

  var body: some View {
    Section(accountsText("services.dialog.fields")) {
      ForEach($fields) { $field in
        TextField(accountsText("services.dialog.fieldName"), text: $field.name)
        Picker(accountsText("services.dialog.fieldType"), selection: $field.type) {
          ForEach(["text", "integer", "enum", "date", "time"], id: \.self) {
            Text(accountsText("services.dialog.fieldTypes." + $0)).tag($0)
          }
        }
        Toggle(accountsText("services.dialog.fieldRequired"), isOn: $field.required)
        if field.type == "enum" {
          TextField(accountsText("services.dialog.fieldOptions", ["name": field.name]), text: $field.options, axis: .vertical)
        } else if field.type == "text" {
          TextField(accountsText("services.dialog.fieldMaxLength"), value: $field.length, format: .number).keyboardType(.numberPad)
        }
        Button(accountsText("services.dialog.removeField", ["name": field.name]), role: .destructive) {
          fields.removeAll { $0.id == field.id }
        }
      }
      Button(accountsText("services.dialog.addField")) { fields.append(.init()) }.disabled(fields.count >= 20)
    }
  }
}

struct AccountsServiceCapability {
  var kind: String
  var origins: String
  var account: String
  var calendar: String
  var operations: Set<String>
  var app: String
  var instance: String
  var tools: Set<String>

  init(_ service: ChatValue) {
    let value = service["capability"]
    kind = value == .null ? "team_browser" : value["kind"].text
    origins = value["origins"].items.map(\.text).joined(separator: "\n")
    account = value["accountId"].text
    calendar = value["calendarId"].text.isEmpty ? "primary" : value["calendarId"].text
    operations = value["operations"] == .null ? ["freebusy"] : Set(value["operations"].items.map(\.text))
    app = service["connectorContext"]["appKey"].text
    instance = value["instanceId"].text
    tools = Set(value["toolNames"].items.map(\.text))
  }

  var payload: [String: Any] {
    switch kind {
    case "connector": return ["kind": kind, "instanceId": instance, "toolNames": tools.sorted()]
    case "calendar": return ["kind": kind, "accountId": account, "calendarId": calendar, "operations": operations.sorted()]
    default: return ["kind": kind, "origins": origins.split(whereSeparator: \.isWhitespace).map(String.init)]
    }
  }
}

struct AccountsServiceCapabilityForm: View {
  let api: ChatAPI
  @Binding var draft: AccountsServiceCapability

  private func membership(_ set: Binding<Set<String>>, _ value: String) -> Binding<Bool> {
    Binding(get: { set.wrappedValue.contains(value) }, set: {
      if $0 { set.wrappedValue.insert(value) } else { set.wrappedValue.remove(value) }
    })
  }

  var body: some View {
    Picker(accountsText("services.dialog.capability"), selection: $draft.kind) {
      ForEach(["team_browser", "calendar", "connector"], id: \.self) {
        Text(accountsText("services.dialog.kinds." + $0)).tag($0)
      }
    }
    switch draft.kind {
    case "team_browser":
      TextField(accountsText("services.dialog.origins"), text: $draft.origins, axis: .vertical).textInputAutocapitalization(.never)
    case "calendar":
      AccountsLoad(load: { try await api.get("/api/v1/comms/connections") }) { data in
        Picker(accountsText("services.dialog.calendarAccount"), selection: $draft.account) {
          Text(accountsText("services.dialog.chooseAccount")).tag("")
          ForEach(data["connections"].items.filter { $0["provider"].text == "google" }, id: \.id) {
            Text($0["externalUserId"].text).tag($0.id)
          }
        }
      }
      TextField(accountsText("services.dialog.calendarId"), text: $draft.calendar)
      ForEach(["freebusy", "create"], id: \.self) { op in
        Toggle(accountsText("services.dialog.operationChoices." + op), isOn: membership($draft.operations, op))
      }
    default:
      AccountsLoad(load: { try await api.get("/api/v1/integrations/apps?installed=true") }) { data in
        Picker(accountsText("services.dialog.app"), selection: $draft.app) {
          Text(accountsText("services.dialog.chooseApp")).tag("")
          ForEach(data["apps"].items, id: \.id) { app in
            Text(app.label).tag(app["slug"].text.isEmpty ? app.id : app["slug"].text)
          }
        }.onChange(of: draft.app) { _, _ in draft.instance = ""; draft.tools = [] }
      }
      if !draft.app.isEmpty {
        AccountsLoad(load: { try await api.get("/api/v1/integrations/apps/" + draft.app) }) { app in
          Picker(accountsText("services.dialog.connection"), selection: $draft.instance) {
            Text(accountsText("services.dialog.chooseAccount")).tag("")
            ForEach(app["connections"].items, id: \.id) { Text($0.label).tag($0.id) }
          }.onChange(of: draft.instance) { _, _ in draft.tools = [] }
          ForEach(app["capabilities"]["tools"].items, id: \.self) { tool in
            Toggle(tool["name"].text, isOn: membership($draft.tools, tool["name"].text))
          }
        }.id(draft.app)
      }
    }
  }
}
