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

  func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    error = nil
    task = Task {
      defer { busy = false }
      do { try await operation() }
      catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
  }

  func cancel() { task?.cancel() }
}

struct AccountsLoad<Content: View>: View {
  let load: () async throws -> ChatValue
  let recovery: (() -> Void)?
  let cancelLoading: (() -> Void)?
  @ViewBuilder let content: (ChatValue) -> Content
  @State private var data: ChatValue?
  @State private var failure: String?

  init(load: @escaping () async throws -> ChatValue, recovery: (() -> Void)? = nil, cancelLoading: (() -> Void)? = nil,
    @ViewBuilder content: @escaping (ChatValue) -> Content) {
    self.load = load
    self.recovery = recovery
    self.cancelLoading = cancelLoading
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
          } catch { if !Task.isCancelled { failure = error.localizedDescription } }
        }
      }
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
        AccountsDetail(api: api, id: id, navigate: navigate)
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

func accountsState(_ endpoint: ChatValue) -> String {
  if endpoint["status"].text == "disconnected" { return "disconnected" }
  if endpoint["connection"]["status"].text == "needs_reauthorization" { return "needs_reconnecting" }
  if endpoint["status"].text == "read_only" {
    return endpoint["provider"].text == "whatsapp" && endpoint["audience"] != .null ? "finishing_setup" : "read_only"
  }
  return "connected"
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
    return .object(["endpoints": data["endpoints"], "availableMailboxes": data["availableMailboxes"], "forms": .array(forms)])
  }

  var body: some View {
    List {
      AccountsLoad(load: directory) { data in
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
                }
              }
            }
          }
        }
        ForEach(rows, id: \.id) { row in
          Button {
            navigate(accountsHome + "/" + row.id)
          } label: {
            VStack(alignment: .leading) {
              Text(row.label).foregroundStyle(.primary)
              if row["address"].text != row.label { Text(row["address"].text).font(.subheadline) }
              Text(accountsText("accounts.channelState." + accountsState(row))).font(.caption)
            }
          }
        }
        if !api.teamID.isEmpty {
          Button(accountsText("accounts.add.action")) { adding = true }
            .sheet(isPresented: $adding) {
              NavigationStack {
                AccountsAdd(api: api, mailboxes: data["availableMailboxes"].items.filter { $0["teamId"].text == api.teamID }, navigate: { route in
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
