import NessieUI
import SwiftUI

struct DevCI: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var revision = 0

  var body: some View {
    List {
      DevRead(api: api, path: devRoot + "/github-ci/connection", loadingKey: "ciPage.loading",
              errorKey: "ciPage.connectionError", revision: revision) { data in
        let status = data["status"].text
        let scope = data["preferenceScope"].text
        if status == "ready", !scope.isEmpty {
          DevRepositories(api: api, scope: scope, revision: revision).id(scope)
        } else {
          NessieNotice(devWord("ciPage", status == "disconnected" ? "connectDescription" : status))
        }
        NessieButton(devText("ciPage.manageConnection")) { navigate(data["appPath"].text) }
      }
    }.navigationTitle(devText("dashboard.ci")).refreshable { revision += 1 }
  }
}

private struct DevRepositories: View {
  let api: ChatAPI
  let scope: String
  let revision: Int
  @State private var query = ""
  @State private var matches: [String] = []
  @State private var failed = false
  @State private var options: DevCIOptions?
  private var key: String { "dev.ci." + scope }
  private let root = devRoot + "/github-ci"

  var body: some View {
    Section {
      NessieTextField(devText("ciPage.searchPlaceholder"), text: $query)
      if failed { NessieNotice(devText("ciPage.searchError"), tone: .danger) }
      if let selected = options {
        ForEach(Array(Set(selected.repositories + matches)).sorted(), id: \.self) { name in
          let chosen = selected.repositories.contains(name)
          NessieListRow(name, meta: chosen ? "✓" : nil, isEmphasized: chosen) {
            if chosen {
              options?.repositories.removeAll { $0 == name }
            } else if selected.repositories.count < 200 { options?.repositories.append(name) }
          }
        }
        Picker(devText("ciPage.sort"), selection: Binding(get: { selected.sort }, set: { options?.sort = $0 })) {
          ForEach(["newest", "oldest", "repository"], id: \.self) { Text(devWord("ciPage.sortBy", $0)).tag($0) }
        }
        Stepper(devText("ciPage.perRepository") + " · " + String(selected.perRepository), value: Binding(
          get: { selected.perRepository }, set: { options?.perRepository = $0 }), in: 1...20)
        if selected.repositories.isEmpty { NessieNotice(devText("ciPage.chooseDescription")) } else { report(selected) }
      }
    }
    .onAppear {
      guard options == nil else { return }
      options = UserDefaults.standard.data(forKey: key).flatMap {
        try? JSONDecoder().decode(DevCIOptions.self, from: $0)
      } ?? DevCIOptions()
    }
    .onChange(of: options) { _, value in
      if let value { UserDefaults.standard.set(try? JSONEncoder().encode(value), forKey: key) }
    }
    .task(id: query) {
      matches = []
      failed = false
      guard query.count >= 2 else { return }
      do {
        try await Task.sleep(for: .milliseconds(350))
        let result = try await api.get(root + "/repositories", "POST", ["query": query])
        if !Task.isCancelled { matches = result["repositories"].items.map(\.text) }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func report(_ selected: DevCIOptions) -> some View {
    let address = root + "/pull-requests"
    let identity = [scope, selected.sort, String(selected.perRepository)] + selected.repositories
    return DevRead(api: api, path: address + "#" + identity.joined(separator: "|"),
                   loadingKey: "ciPage.loading", errorKey: "ciPage.loadError", revision: revision,
                   every: { _ in .seconds(60) }, request: {
      try await api.get(address, "POST", ["repositories": selected.repositories,
        "sort": selected.sort, "perRepository": selected.perRepository])
    }, content: { data in
      if data["incomplete"].yes {
        NessieNotice(devText("ciPage.incomplete"))
      } else if data["pullRequests"].items.isEmpty { NessieNotice(devText("ciPage.clear")) }
      ForEach(data["pullRequests"].items, id: \.self) { pull in
        if let url = URL(string: pull["url"].text), url.scheme == "https", url.host == "github.com" {
          Link(destination: url) { NessieListRow(pull["title"].text, subtitle: pull["repository"].text) }
        }
      }
    })
  }
}

private struct DevCIOptions: Codable, Equatable {
  var repositories: [String] = []
  var sort = "newest"
  var perRepository = 3
}

struct DevModels: View {
  let api: ChatAPI
  @State private var revision = 0
  @State private var draft: ChatValue?
  @State private var saving = false
  @State private var reset = false
  @State private var failed = false
  private let path = devRoot + "/model-preferences"

  var body: some View {
    List {
      DevRead(api: api, path: path, loadingKey: "work.loading", errorKey: "modelPreferences.loadError",
              revision: revision, every: { _ in nil }, content: { data in
        let current = draft ?? data
        let rows = current["rows"].items
        let editable = data["canEdit"].yes && !saving
        if failed { NessieNotice(devText("modelPreferences.loadError"), tone: .danger) }
        ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
          Section {
            if editable {
              DevModelFields(row: row, models: data["availableModels"].items) { replacement in
                var next = rows
                next[index] = replacement
                change(current, next)
              }
              Menu(devText("modelPreferences.actions.rowMenu")) {
                if index > 0 {
                  Button(devText("modelPreferences.reorder.up", ["index": String(index + 1)])) {
                    var next = rows
                    next.swapAt(index, index - 1)
                    change(current, next)
                  }
                }
                Button(devText("modelPreferences.actions.delete"), role: .destructive) {
                  change(current, rows.filter { $0.id != row.id })
                }
              }
            } else {
              NessieListRow(row["modelSlug"].text, subtitle: devDetails(devWorkType(row), row["notes"].text),
                            meta: row["effort"].text)
            }
          }
        }
        if editable {
          NessieButton(devText("modelPreferences.actions.addRow")) {
            change(current, rows + [.object([
              "id": .string(UUID().uuidString), "modelSlug": .string(""), "workTypeCustom": .string(""),
              "presetKey": .null, "presetVersion": .null, "editedFromDefault": .flag(false), "workTypeKey": .null,
              "effort": .null, "maxEffort": .null, "notes": .string("")
            ])])
          }
          if draft != nil {
            NessieButton(devText("common.save")) { save(current) }
            NessieButton(devText("common.cancel")) { draft = nil; failed = false }
          }
          NessieButton(devText("modelPreferences.actions.resetDefaults")) { reset = true }
            .confirmationDialog(devText("modelPreferences.actions.resetDefaults"), isPresented: $reset) {
              Button(devText("modelPreferences.actions.resetDefaults"), role: .destructive) {
                save(current, reset: true)
              }
            }
        }
        if draft == nil { Section(devText("modelPreferences.preview.title")) { Text(data["compiled"]["prompt"].text) } }
      })
    }.navigationTitle(devText("modelPreferences.title")).refreshable { revision += 1 }
  }

  private func change(_ data: ChatValue, _ rows: [ChatValue]) { draft = data.devReplacing(["rows": .array(rows)]) }

  private func save(_ value: ChatValue, reset: Bool = false) {
    guard !saving else { return }
    var body: [String: Any] = ["expectedRevision": value["revision"].count]
    if reset { body["resetToDefaults"] = ["removeCustomRows": false] } else { body["rows"] = value["rows"].devJSON }
    saving = true
    Task {
      defer { saving = false }
      do {
        try await api.get(path, "PUT", body)
        draft = nil
        failed = false
        revision += 1
      } catch { failed = true }
    }
  }
}

private func devWorkType(_ row: ChatValue) -> String {
  row["workTypeKey"] == .null ? row["workTypeCustom"].text
      : devWord("modelPreferences.workTypes", row["workTypeKey"].text)
}

private struct DevModelFields: View {
  let row: ChatValue
  let models: [ChatValue]
  let change: (ChatValue) -> Void

  private func field(_ name: String) -> Binding<String> {
    Binding(get: { name == "workTypeCustom" ? devWorkType(row) : row[name].text }, set: { value in
      var fields: [String: ChatValue] = [name: .string(value)]
      if name == "workTypeCustom" { fields["workTypeKey"] = .null }
      if name == "modelSlug" { fields["effort"] = .null; fields["maxEffort"] = .null }
      if value.isEmpty && ["effort", "maxEffort"].contains(name) { fields[name] = .null }
      if row["presetKey"] != .null { fields["editedFromDefault"] = .flag(true) }
      change(row.devReplacing(fields))
    })
  }

  var body: some View {
    let slug = row["modelSlug"].text
    let efforts = models.first { $0["slug"].text == slug }?["efforts"].items ?? []
    Picker(devText("modelPreferences.columns.model"), selection: field("modelSlug")) {
      ForEach(Array(Set(models.map { $0["slug"].text } + [slug])).sorted(), id: \.self) {
        Text($0.isEmpty ? devText("newSession.chooseModel") : $0).tag($0)
      }
    }
    NessieTextField(devText("modelPreferences.columns.workType"), text: field("workTypeCustom"))
    NessieTextField(devText("modelPreferences.columns.notes"), text: field("notes"))
    if !efforts.isEmpty {
      ForEach(["effort", "maxEffort"], id: \.self) { key in
        Picker(devText(key == "effort" ? "modelPreferences.columns.effort" : "modelPreferences.effort.upTo"),
               selection: field(key)) {
          Text(devText("modelPreferences.effort.modelDefault")).tag("")
          ForEach(efforts, id: \.self) { Text($0.text).tag($0.text) }
        }
      }
    }
  }
}
