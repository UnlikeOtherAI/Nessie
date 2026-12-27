import NessieUI
import SwiftUI

let accountsHome = "/comms/accounts"
let accountsAPI = "/api/v1/comms/endpoints"

func accountsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "ClientsAccounts")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

func accountsURL(_ path: String, _ items: [URLQueryItem]) -> String {
  var parts = URLComponents()
  parts.path = path
  parts.queryItems = items.isEmpty ? nil : items
  return parts.string ?? path
}

@MainActor
final class AccountsAction: ObservableObject {
  @Published var busy = false
  @Published var error: String?
  private var task: Task<Void, Never>?

  func run(refusal: @escaping (Error) -> String = { accountsRefusal($0) },
    _ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    error = nil
    task = Task {
      defer { busy = false }
      do { try await operation() }
      catch { if !Task.isCancelled { self.error = refusal(error) } }
    }
  }

  func cancel() { task?.cancel() }
}

struct AccountsLoad<Content: View>: View {
  let load: () async throws -> ChatValue
  let recovery: (() -> Void)?
  let cancelLoading: (() -> Void)?
  let readsOnReturn: Bool
  @ViewBuilder let content: (ChatValue) -> Content
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var data: ChatValue?
  @State private var failure: String?

  init(load: @escaping () async throws -> ChatValue, recovery: (() -> Void)? = nil, cancelLoading: (() -> Void)? = nil,
    readsOnReturn: Bool = false, @ViewBuilder content: @escaping (ChatValue) -> Content) {
    self.load = load
    self.recovery = recovery
    self.cancelLoading = cancelLoading
    self.readsOnReturn = readsOnReturn
    self.content = content
  }

  var body: some View {
    Group {
      if let failure {
        VStack(alignment: .leading) {
          Text(failure).foregroundStyle(.secondary)
          Button(accountsText("common.retry")) { self.failure = nil }
          if let recovery { Button(accountsText("connect.startAgain"), action: recovery) }
        }
      } else if let data { content(data) }
      else {
        ProgressView().task {
          do {
            let value = try await load()
            try Task.checkCancellation()
            data = value
          } catch { if !Task.isCancelled { failure = accountsRefusal(error) } }
        }
      }
    }
    // Something may have been added, renamed or removed on the page the person comes back from.
    .onChange(of: visible) { shown in
      guard shown, readsOnReturn, data != nil else { return }
      Task { if let value = try? await load() { data = value } }
    }
    .toolbar {
      if data == nil, let cancelLoading {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: cancelLoading) }
      }
    }
  }
}

struct ClientsAccountsPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void

  private var url: URLComponents? { URLComponents(string: route) }
  private var segments: [String] { (url?.path ?? "").split(separator: "/").map(String.init) }
  private func query(_ name: String) -> String? { url?.queryItems?.first { $0.name == name }?.value }
  var body: some View {
    page.id(api.owner + route)
  }

  @ViewBuilder private var page: some View {
    let parts = segments
    if parts == ["comms", "accounts"] {
      AccountsList(api: api, navigate: navigate)
    } else if parts == ["comms", "accounts", "connect"] {
      AccountsMeta(api: api, session: query("session"), navigate: navigate)
    } else if parts.count >= 3, parts.prefix(2) == ["comms", "accounts"], UUID(uuidString: parts[2]) != nil {
      let id = parts[2]
      if parts.count == 3 {
        AccountsDetail(api: api, id: id, hired: query("hired"), navigate: navigate)
      } else if parts[3] == "activity", parts.count == 4 || (parts.count == 6 || parts.count == 8)
        && parts[4] == "threads" && UUID(uuidString: parts[5]) != nil
        && (parts.count == 6 || parts[6] == "replies" && UUID(uuidString: parts[7]) != nil) {
        AccountsActivity(api: api, id: id, thread: parts.count >= 6 ? parts[5] : query("thread"),
          root: parts.count == 8 ? parts[7] : nil, query: url?.queryItems ?? [], navigate: navigate)
      } else { unavailable }
    } else { unavailable }
  }

  private var unavailable: some View {
    Text(accountsText("accounts.error")).navigationTitle(accountsText("accounts.title"))
  }
}

struct AccountsList: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var adding = false
  @State private var revision = 0

  private func directory() async throws -> ChatValue {
    async let accounts = api.get(accountsAPI)
    async let signups = try? api.get("/api/v1/comms/newsletter/forms")
    async let contacts = try? api.get("/api/v1/comms/contact-forms")
    let (data, signupData, contactData) = try await (accounts, signups, contacts)
    var forms: [ChatValue] = []
    for (path, source) in [("newsletter/forms", signupData), ("contact-forms", contactData)] {
      for form in source?["forms"].items ?? [] where form["channel"].yes && form["installation"] != .null {
        forms.append(.object(["id": .string("/comms/" + path + "/" + form.id), "form": form]))
      }
    }
    forms.sort { $0["form"]["installation"]["lastSeenAt"].text > $1["form"]["installation"]["lastSeenAt"].text }
    return .object(["endpoints": data["endpoints"], "availableMailboxes": data["availableMailboxes"],
      "forms": .array(forms)])
  }

  var body: some View {
    ThemedList {
      AccountsLoad(load: directory, readsOnReturn: true) { data in
        let rows = data["endpoints"].items
        if rows.isEmpty && data["forms"].items.isEmpty {
          Text(accountsText("accounts.empty")).font(.headline)
          Text(accountsText("accounts.emptyHelp"))
        }
        if !data["forms"].items.isEmpty {
          Section(accountsText("accounts.websites.title")) {
            ForEach(data["forms"].items, id: \.id) { row in
              let form = row["form"]
              let origin = form["installation"]["origins"].items.first?.text ?? ""
              Button { navigate(row.id) } label: {
                VStack(alignment: .leading) {
                  Text(URL(string: origin)?.host ?? origin)
                  Text(form.label).font(.caption).foregroundStyle(.secondary)
                  let seen = row.id.contains("contact-forms") ? "seenContact" : "seen"
                  AccountsHint(text: accountsText("accounts.websites." + seen,
                    ["when": DevTime.relative(form["installation"]["lastSeenAt"].text)]))
                }
              }
            }
          }
        }
        ForEach(rows, id: \.id) { row in
          Button {
            navigate(accountsHome + "/" + row.id)
          } label: {
            AccountsListRow(endpoint: row, team: api.teams.first { $0.id == api.teamID }?.label ?? "")
          }
        }
        if !api.teamID.isEmpty {
          Button(accountsText("accounts.add.action")) { adding = true }
            .sheet(isPresented: $adding) {
              NavigationStack {
                AccountsAdd(api: api, mailboxes: data["availableMailboxes"].items.filter { $0["teamId"].text ==
                  api.teamID }, navigate: { route in
                  adding = false
                  navigate(route)
                }, cancel: { adding = false })
              }
            }
        }
      }
    }
    .id(revision)
    .refreshable { revision += 1 }
    .navigationTitle(accountsText("accounts.title"))
  }
}

private struct AccountsListRow: View {
  let endpoint: ChatValue
  let team: String

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(endpoint.label).foregroundStyle(.primary)
      let subtitle = accountsSubtitle(endpoint, team: team)
      if !subtitle.isEmpty { Text(subtitle).font(.subheadline).foregroundStyle(.secondary) }
      let state = accountsStateLine(endpoint)
      HStack(spacing: NessieSpace.s6) {
        NessieBrandMark(commsProviderMark(endpoint["provider"].text), size: .sm)
        Text(accountsText("providers." + endpoint["provider"].text) + " · " + state.text)
          .font(.caption).foregroundStyle(state.attention ? Color.orange : Color.secondary)
      }
      if let health = accountsHealthLine(endpoint) { AccountsWarning(text: health) }
    }
  }
}
