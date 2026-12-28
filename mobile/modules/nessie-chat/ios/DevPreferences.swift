import NessieUI
import SwiftUI

struct DevCI: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var revision = 0

  var body: some View {
    ThemedList {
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
  @State private var searchAttempt = 0
  @State private var failedTerm: String?
  @State private var searched: (query: String, matches: [String], incomplete: Bool)?
  @State private var options: DevCIOptions?
  private var key: String { "dev.ci." + scope }
  private let root = devRoot + "/github-ci"

  var body: some View {
    Section {
      NessieTextField(devText("ciPage.searchPlaceholder"), text: $query)
      Text(devText("ciPage.repositoryHint"))
      search
      if let selected = options {
        let matches = searched?.query == term ? searched?.matches ?? [] : []
        ForEach(Array(Set(selected.repositories + matches)).sorted(), id: \.self) { name in
          let chosen = selected.repositories.contains(name)
          NessieChoiceRow(name, kind: .multiple, isSelected: chosen) {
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
    .task(id: [term, String(searchAttempt)]) { await find() }
  }

  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  @ViewBuilder private var search: some View {
    if term.count >= 2 {
      if failedTerm == term {
        NessieErrorState(devText("ciPage.searchError"), layout: .inline) { searchAttempt += 1 }
      } else if let searched, searched.query == term {
        if searched.incomplete {
          NessieNotice(devText("ciPage.searchIncomplete")) {
            NessieButton(devText("monitor.retry"), variant: .secondary) { searchAttempt += 1 }
          }
        } else if searched.matches.isEmpty {
          NessieNotice(devText("ciPage.noRepositories"))
        }
      } else {
        ProgressView(devText("ciPage.searching"))
      }
    }
  }

  private func find() async {
    let asked = term
    failedTerm = nil
    searched = nil
    guard asked.count >= 2 else { return }
    do {
      try await Task.sleep(for: .milliseconds(300))
      let result = try await api.get(root + "/repositories", "POST", ["query": asked])
      guard !Task.isCancelled else { return }
      searched = (asked, result["repositories"].items.map(\.text), result["incomplete"].yes)
    } catch { if !Task.isCancelled { failedTerm = asked } }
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
      if data["incomplete"].yes { NessieNotice(devText("ciPage.incomplete")) }
      if data["pullRequests"].items.isEmpty {
        NessieNotice(devText(data["incomplete"].yes ? "ciPage.unconfirmed" : "ciPage.clear"))
      }
      ForEach(data["pullRequests"].items, id: \.self) { pull in
        if let url = URL(string: pull["url"].text), url.scheme == "https", url.host == "github.com" {
          Link(destination: url) {
            NessieListRow(pull["title"].text, subtitle: pull["repository"].text + " #" + String(pull["number"].count),
                          meta: devText("ciPage.updated", ["time": DevTime.relative(pull["updatedAt"].text)]))
          }
        }
      }
      if !data["checkedAt"].text.isEmpty {
        Text(devText("dashboard.ciChecked", ["time": DevTime.relative(data["checkedAt"].text)]))
      }
    })
  }
}

private struct DevCIOptions: Codable, Equatable {
  var repositories: [String] = []
  var sort = "newest"
  var perRepository = 3
}
