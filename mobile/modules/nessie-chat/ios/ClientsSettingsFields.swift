import SwiftUI

func crmSettingsText(_ key: String) -> String { settingsText("commsCrm." + key) }

struct SettingsFields: View {
  let api: ChatAPI
  let kind: String
  let team: String
  let object: String
  let navigate: (String) -> Void
  @StateObject private var request = SettingsRequest()
  @State private var authorities = ChatValue.null
  @State private var selection = ""
  @State private var initialObject = ""
  private var teams: [ChatValue] {
    authorities["teams"].items.filter { team in authorities["authorities"].items.contains { $0["teamId"].text == team.id } }
  }
  var body: some View {
    Form {
      SettingsStatus(request: request) { Task { await load() } }
      if authorities != .null {
        Picker(crmSettingsText("settings.team"), selection: Binding(get: { selection }, set: { selection = $0; initialObject = "" })) {
          Text(crmSettingsText("fields.chooseTeam")).tag("")
          ForEach(teams, id: \.id) { Text($0.label).tag($0.id) }
        }
        if teams.contains(where: { $0.id == selection }),
          let authority = authorities["authorities"].items.first(where: { $0["teamId"].text == selection }) {
          SettingsTeamFields(api: api, team: selection, provider: authority["provider"].text, kind: kind,
            initialObject: initialObject, navigate: navigate).id(selection)
        } else {
          Text(crmSettingsText(teams.isEmpty ? "create.noCrm" : "fields.chooseTeam"))
          Button(crmSettingsText("create.configure")) { navigate("/admin/apps/deep-crm") }
        }
      }
    }.navigationTitle(crmSettingsText(kind == "objects" ? "fields.title" : kind == "businesses" ? "fields.businessTitle" : "fields.contactTitle"))
      .task { await load() }
  }
  private func load() async {
    await request.run {
      authorities = try await api.get("/api/comms/crm-authorities")
      selection = !team.isEmpty ? team : teams.count == 1 ? teams[0].id : ""
      initialObject = object
    }
  }
}

private struct SettingsTeamFields: View {
  let api: ChatAPI
  let team: String
  let provider: String
  let kind: String
  let initialObject: String
  let navigate: (String) -> Void
  @State private var catalog = ChatValue.null
  @State private var object = ""
  @StateObject private var request = SettingsRequest()
  private var scope: String { settingsSegment(provider) + "/" + settingsSegment(team) }
  var body: some View {
    Section {
      SettingsStatus(request: request) { Task { await load() } }
      if catalog != .null {
        if kind == "objects" {
          Picker(crmSettingsText("profiles.object"), selection: $object) {
            Text(crmSettingsText("profiles.chooseObject")).tag("")
            ForEach(catalog["objects"].items, id: \.id) { Text($0.label).tag($0.id) }
          }
        }
        if kind != "objects" || catalog["objects"].items.contains(where: { $0.id == object }) {
          SettingsFieldList(api: api, scope: scope, kind: kind, object: object, catalog: catalog, navigate: navigate).id(object)
        } else {
          Text(crmSettingsText("profiles.chooseObject"))
          Button(crmSettingsText("create.configure")) { navigate("/admin/apps/deep-crm") }
        }
      }
    }.task { await load() }
  }
  private func load() async {
    await request.run {
      catalog = try await api.get("/api/comms/crm-profiles/" + scope + "/catalog")
      object = kind == "objects" ? initialObject : ""
    }
  }
}

private struct FieldOperation: Identifiable {
  let id = UUID()
  var field: ChatValue
  var archive = false
}

private struct SettingsFieldList: View {
  let api: ChatAPI
  let scope: String
  let kind: String
  let object: String
  let catalog: ChatValue
  let navigate: (String) -> Void
  @StateObject private var request = SettingsRequest()
  @State private var schema = ChatValue.null
  @State private var query = ""
  @State private var operation: FieldOperation?
  private var path: String {
    "/api/comms/crm-records/" + settingsSegment(kind) + "/" + scope + (object.isEmpty ? "" : "/objects/" + settingsSegment(object))
  }
  private var filtered: [ChatValue] {
    schema["fields"].items.filter { $0["custom"].yes && (query.isEmpty || $0.label.localizedCaseInsensitiveContains(query)) }
  }
  var body: some View {
    Section {
      SettingsStatus(request: request) { Task { await load() } }
      if schema != .null {
        if schema["canConfigure"].yes {
          Button(crmSettingsText("fields.add")) { operation = FieldOperation(field: .null) }
        } else { Text(crmSettingsText("fields.adminRequired")) }
        TextField(crmSettingsText("fields.search"), text: $query)
        if filtered.isEmpty { Text(crmSettingsText("fields.empty")) }
        ForEach(filtered, id: \.self) { field in
          VStack(alignment: .leading) {
            Text(field.label)
            Text(crmSettingsText("fields.types." + field["type"].text)).foregroundStyle(.secondary)
            if schema["canConfigure"].yes && field["archivable"].yes {
              HStack {
                if field["type"].text != "unsupported" {
                  Button(crmSettingsText("fields.edit")) { operation = FieldOperation(field: field) }
                }
                Button(crmSettingsText("fields.archive"), role: .destructive) { operation = FieldOperation(field: field, archive: true) }
              }.buttonStyle(.borderless)
            }
          }
        }
        if schema["canConfigure"].yes {
          Button(crmSettingsText("profiles.objects")) { navigate("/comms/objects/" + scope) }
        }
      }
    }.task { await load() }
      .sheet(item: $operation, onDismiss: { Task { await load() } }) { op in
        SettingsFieldEditor(api: api, schema: schema, catalog: catalog, path: path, field: op.field,
          archive: op.archive, reconnect: { operation = nil; navigate("/admin/apps/deep-crm") })
      }
  }
  private func load() async {
    await request.run { schema = .null; schema = try await api.get(path + "/schema") }
  }
}
