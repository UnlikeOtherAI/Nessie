import SwiftUI

struct AccountsServiceField: Identifiable {
  let id = UUID()
  var name: String
  var type: String
  var required: Bool
  var options: String
  var length: String

  init(_ value: ChatValue = .null) {
    name = value["name"].text
    type = value == .null ? "text" : value["type"].text
    required = value == .null || value["required"].yes
    options = value["options"].items.map(\.text).joined(separator: "\n")
    length = value["maxLength"] == .null ? "200" : String(value["maxLength"].count)
  }
}

struct AccountsServiceFields: View {
  @Binding var fields: [AccountsServiceField]
  let issues: [AccountsServiceIssue]

  private func label(_ field: AccountsServiceField) -> String {
    let name = field.name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !name.isEmpty { return name }
    let number = (fields.firstIndex { $0.id == field.id } ?? 0) + 1
    return accountsText("services.dialog.fieldNumbered", ["number": String(number)])
  }

  var body: some View {
    Section(accountsText("services.dialog.fields")) {
      ForEach($fields) { $field in
        VStack(alignment: .leading) {
          AccountsHint(text: accountsText("services.dialog.fieldName",
            ["number": String((fields.firstIndex { $0.id == field.id } ?? 0) + 1)]))
          TextField(accountsText("services.dialog.fieldNamePlaceholder"), text: $field.name)
        }
        Picker(accountsText("services.dialog.fieldType", ["name": label(field)]), selection: $field.type) {
          ForEach(["text", "date", "time", "integer", "enum"], id: \.self) {
            Text(accountsText("services.dialog.fieldTypes." + $0)).tag($0)
          }
        }
        Toggle(accountsText("services.dialog.fieldRequiredNamed", ["name": label(field)]), isOn: $field.required)
        if field.type == "enum" {
          VStack(alignment: .leading) {
            AccountsHint(text: accountsText("services.dialog.fieldOptions", ["name": label(field)]))
            TextField(accountsText("services.dialog.fieldOptionsPlaceholder"), text: $field.options, axis: .vertical)
          }
        } else if field.type == "text" {
          LabeledContent(accountsText("services.dialog.fieldMaxLength")) {
            TextField("", text: $field.length).keyboardType(.numberPad).multilineTextAlignment(.trailing)
          }
        }
        if let issue = issues.first(where: { $0.at == "fields" && $0.field == field.id }) {
          Text(issue.message).font(.footnote).foregroundStyle(.red)
        }
        Button(accountsText("services.dialog.removeField", ["name": label(field)]), role: .destructive) {
          fields.removeAll { $0.id == field.id }
        }.disabled(fields.count == 1)
      }
      Button(accountsText("services.dialog.addField")) { fields.append(.init()) }.disabled(fields.count >= 20)
      AccountsHint(text: accountsText("services.dialog.fieldsHelp"))
    }
  }
}

/// What the job may use and nothing else: the team's browser, one app's tools or one calendar.
struct AccountsServiceCapabilityForm: View {
  let api: ChatAPI
  @Binding var draft: AccountsServiceDraft

  private func membership(_ set: WritableKeyPath<AccountsServiceDraft, [String]>, _ value: String) -> Binding<Bool> {
    Binding(get: { draft[keyPath: set].contains(value) }, set: {
      if $0 { draft[keyPath: set].append(value) } else { draft[keyPath: set].removeAll { $0 == value } }
    })
  }

  var body: some View {
    Section(accountsText("services.dialog.capability")) {
      Picker(accountsText("services.dialog.capability"), selection: $draft.kind) {
        ForEach(["team_browser", "connector", "calendar"], id: \.self) {
          Text(accountsText("services.dialog.kinds." + $0)).tag($0)
        }
      }
      switch draft.kind {
      case "team_browser": origins
      case "connector": connector
      default: calendar
      }
    }
  }

  @ViewBuilder private var origins: some View {
    AccountsHint(text: accountsText("services.dialog.origins"))
    TextField("https://booking.example.com", text: $draft.origins, axis: .vertical)
      .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
    AccountsHint(text: accountsText("services.dialog.originsHelp"))
  }

  private func installedApps() async throws -> ChatValue {
    try await api.get("/api/v1/integrations/apps?installed=true")
  }

  private func selectedApp() async throws -> ChatValue {
    draft.app.isEmpty ? .null : try await api.get("/api/v1/integrations/apps/" + draft.app)
  }

  private func connections() async throws -> ChatValue { try await api.get("/api/v1/comms/connections") }

  private var connector: some View {
    AccountsLoad(load: installedApps) { data in
      let installed = data["apps"].items
      if installed.isEmpty && draft.instance.isEmpty {
        AccountsHint(text: accountsText("services.dialog.noApps"))
      } else {
        Picker(accountsText("services.dialog.app"), selection: $draft.app) {
          Text(accountsText(!draft.instance.isEmpty && draft.app.isEmpty ? "services.dialog.currentConnection"
            : "services.dialog.chooseApp")).tag("")
          let kept = draft.connection["appKey"].text
          if !kept.isEmpty && !installed.contains(where: { slug($0) == kept }) {
            Text(draft.connection["appName"].text).tag(kept)
          }
          ForEach(installed, id: \.id) { Text($0.label).tag(slug($0)) }
        }
        if !draft.app.isEmpty || !draft.instance.isEmpty { account }
      }
    }
  }

  private func slug(_ app: ChatValue) -> String { app["slug"].text.isEmpty ? app.id : app["slug"].text }

  private var account: some View {
    AccountsLoad(load: selectedApp) { app in
      let connections = app["connections"].items
      let current = connections.contains { $0.id == draft.instance }
      let tools = app["capabilities"]["tools"].items
      Picker(accountsText("services.dialog.connection"), selection: Binding(get: { draft.instance }, set: {
        if $0 != draft.instance { draft.tools = []; draft.connection = .null }
        draft.instance = $0
      })) {
        Text(accountsText("services.dialog.chooseAccount")).tag("")
        if !draft.instance.isEmpty && !current {
          Text(draft.connection["accountName"].text.isEmpty ? accountsText("services.dialog.currentConnection")
            : draft.connection["accountName"].text).tag(draft.instance)
        }
        ForEach(connections, id: \.id) { Text($0.label).tag($0.id) }
      }
      if current && !tools.isEmpty {
        AccountsHint(text: accountsText("services.dialog.tools"))
        ForEach(tools, id: \.self) { tool in
          Toggle(isOn: membership(\.tools, tool["name"].text)) {
            Text(tool["name"].text)
            if !tool["description"].text.isEmpty { AccountsHint(text: tool["description"].text) }
          }
        }
      }
      let retained = draft.tools.filter { name in !current || !tools.contains { $0["name"].text == name } }
      if !retained.isEmpty { AccountsHint(text: retained.joined(separator: ", ")) }
    }.id(draft.app)
  }

  private var calendar: some View {
    Group {
      AccountsLoad(load: connections) { data in
        let accounts = data["connections"].items.filter { $0["provider"].text == "google" }
        if accounts.isEmpty {
          AccountsHint(text: accountsText("services.dialog.noCalendarAccounts"))
        } else {
          Picker(accountsText("services.dialog.calendarAccount"), selection: $draft.account) {
            Text(accountsText("services.dialog.chooseAccount")).tag("")
            ForEach(accounts, id: \.id) { Text($0["externalUserId"].text).tag($0.id) }
          }
        }
      }
      AccountsHint(text: accountsText("services.dialog.calendarId"))
      TextField(accountsText("services.dialog.calendarId"), text: $draft.calendar)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
      AccountsHint(text: accountsText("services.dialog.calendarIdHelp"))
      AccountsHint(text: accountsText("services.dialog.operations"))
      ForEach(["freebusy", "create"], id: \.self) { operation in
        Toggle(accountsText("services.dialog.operationChoices." + operation),
          isOn: membership(\.operations, operation))
      }
    }
  }
}
