import SwiftUI

func mailText(_ key: String) -> String { localizedText(key, table: "ClientsMail") }

struct ClientsMailRoute {
  let parts: [String]
  let query: [String: String]
  let ambiguous: Bool
  init(_ route: String) {
    var components = URLComponents(string: route)
    if let encoded = components?.percentEncodedQuery {
      components?.percentEncodedQuery = encoded.replacingOccurrences(of: "+", with: "%20")
    }
    parts = (components?.percentEncodedPath ?? "").split(separator: "/").map {
      String($0).removingPercentEncoding ?? ""
    }
    let names = (components?.queryItems ?? []).map(\.name)
    ambiguous = Set(names).count != names.count || (components?.queryItems ?? []).contains { $0.value == nil }
    query = Dictionary((components?.queryItems ?? []).compactMap { item in
      item.value.map { (item.name, $0) }
    }, uniquingKeysWith: { first, _ in first })
  }
  var source: String { parts.count >= 3 ? parts[1] : "" }
  var accountID: String { parts.count >= 3 ? parts[2] : "" }
  var folder: String? { source == "mailbox" ? query["folder"] : nil }
  var isCompose: Bool { parts.count == 4 && parts.last == "compose" }
  var threadID: String? { parts.count == 5 && parts[3] == "threads" ? parts[4] : nil }
  static func encode(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? ""
  }
  var base: String { "/mail/" + source + "/" + Self.encode(accountID) }
  var endpoint: String { "/api/v1/comms/mail/accounts/" + source + "/" + Self.encode(accountID) }
  func path(_ path: String, _ params: [String: String] = [:]) -> String {
    var items = params
    if items["folder"] == nil { items["folder"] = folder }
    let suffix = items.keys.sorted().map { Self.encode($0) + "=" + Self.encode(items[$0]!) }.joined(separator: "&")
    return suffix.isEmpty ? path : path + "?" + suffix
  }
  func conversation(_ id: String) -> String { path(endpoint + "/threads/" + Self.encode(id)) }
}

struct ClientsMailPage: View {
  @Environment(\.nativeClientsPageVisible) private var pageVisible
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    let destination = ClientsMailRoute(route)
    let identity = destination.parts.count == 3 ? destination.path(destination.base) : route
    if pageVisible {
      ClientsMailScreen(api: api, route: destination, navigate: navigate)
        .id(identity).id(ObjectIdentifier(api))
    } else {
      Color.clear.navigationTitle(mailText("mail.mail"))
    }
  }
}

private struct ClientsMailScreen: View {
  let api: ChatAPI
  let route: ClientsMailRoute
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @State private var connecting = false
  @State private var accounts: [ChatValue]?
  @State private var error: String?
  @State private var revision = 0
  @State private var request = UUID()
  private var account: ChatValue? {
    accounts?.first { $0.id == route.accountID && $0["source"].text == route.source }
  }
  private func settings(_ row: ChatValue) -> String {
    let mailbox = row["source"].text == "mailbox"
    let root = mailbox && row["scope"].text == "shared" ? "/admin/connections/" : "/settings/accounts/"
    return root + (mailbox ? "mailbox:" : "comms:") + ClientsMailRoute.encode(row.id)
  }
  private func problem(_ row: ChatValue) -> String {
    switch row["status"].text {
    case "needs_reauthorization": return mailText("mail.needReconnect")
    case "disabled": return mailText("mail.accessOff")
    default: return mailText("mail.unavailable")
    }
  }
  var body: some View {
    Group {
      if let error {
        List { Text(error); Button(mailText("mail.tryAgain")) { revision += 1 } }
      } else if let accounts {
        if route.parts == ["mail"] {
          List {
            if accounts.isEmpty { Text(mailText("mail.noAccounts")) }
            ForEach(accounts, id: \.self) { row in
              Button {
                navigate(row["canRead"].yes ? "/mail/" + row["source"].text + "/" + ClientsMailRoute.encode(row.id) : settings(row))
              } label: {
                VStack(alignment: .leading, spacing: 4) {
                  Text(row.label).font(.headline)
                  if row.label != row["address"].text { Text(row["address"].text) }
                  Text(mailText(row["scope"].text == "shared" ? "mail.scopeShared" : "mail.scopePersonal")).font(.caption)
                  if !row["canRead"].yes { Text(problem(row)).font(.caption) }
                }
              }
            }
            Button(mailText("mail.connectOwn")) { connecting = true }
            if !accounts.isEmpty { programs }
          }
        } else if let account {
          if route.isCompose && account["canCompose"].yes {
            ClientsMailCompose(api: api, account: account, route: route, navigate: navigate)
          } else if !account["canRead"].yes || route.isCompose {
            List {
              Text(route.isCompose ? mailText("mail.draftUnavailable") : problem(account))
              Button(mailText("mail.openSettings")) { navigate(settings(account)) }
            }
          } else if let thread = route.threadID {
            ClientsMailThread(api: api, account: account, route: route, thread: thread, revision: revision, navigate: navigate)
          } else if route.parts.count == 3 {
            ClientsMailInbox(api: api, route: route, account: account, revision: revision, navigate: navigate)
          } else { missing }
        } else { missing }
      } else { ProgressView() }
    }
    .navigationTitle(route.isCompose ? mailText("mail.compose") : route.threadID != nil ? mailText("mail.conversation") : account?.label ?? mailText("mail.mail"))
    .toolbar {
      if let account, route.parts.count == 3 {
        if account["canRead"].yes && account["canCompose"].yes {
          Button { ClientsMailCompose.begin(api, path: route.path(route.base + "/compose"), navigate: navigate) }
            label: { Label(mailText("mail.newEmail"), systemImage: "square.and.pencil") }
        }
        Menu {
          Button(mailText("mail.refresh")) { revision += 1 }
          Button(mailText("mail.openSettings")) { navigate(settings(account)) }
          if account["canRead"].yes { programs }
        } label: { Label(L("More actions"), systemImage: "ellipsis.circle") }
      }
    }
    .confirmationDialog(mailText("connect.question"), isPresented: $connecting, titleVisibility: .visible) {
      Button(mailText("mail.provider.gmail")) { navigate("/settings/google") }
      Button(mailText("connect.other")) { navigate("/settings/accounts?tab=mail") }
      Button(mailText("setup.cancel"), role: .cancel) {}
    }
    .task(id: revision) { await reload() }
    .onChange(of: phase) { _, value in if value == .active { revision += 1 } }
    .task {
      var reconnecting = false
      while !Task.isCancelled && api.isActive {
        do {
          let refreshOnConnect = reconnecting
          reconnecting = true
          try await api.channelEvents(after: "", connected: { if refreshOnConnect { revision += 1 } }) { event, _, change in
            guard event == "mail.changed", route.parts.count == 1 ||
              (change["accountId"].text == route.accountID && change["source"].text == route.source) else { return }
            if change["accessEnded"].yes {
              ClientsMailCompose.forgetForms(api: api, source: change["source"].text, accountID: change["accountId"].text)
              accounts = nil
            }
            revision += 1
          }
        } catch { if Task.isCancelled { return } }
        try? await Task.sleep(for: .seconds(3))
      }
    }
  }
  private var programs: some View {
    Button(mailText("mail.aiApps")) { navigate("/settings/security?tab=programs") }
  }
  private var missing: some View {
    List {
      Text(mailText("mail.accountMissing"))
      Button(mailText("mail.chooseAccount")) { navigate("/mail") }
    }
  }
  @MainActor private func reload() async {
    let id = UUID()
    request = id
    do {
      let rows = try await api.get("/api/v1/comms/mail/accounts")
      guard !Task.isCancelled, api.isActive, request == id else { return }
      guard case .array = rows else { throw URLError(.badServerResponse) }
      if route.isCompose, !rows.items.contains(where: {
        $0.id == route.accountID && $0["source"].text == route.source && $0["canCompose"].yes
      }) {
        ClientsMailCompose.forgetForms(api: api, source: route.source, accountID: route.accountID)
      }
      accounts = rows.items
      error = nil
    } catch {
      guard !Task.isCancelled, request == id else { return }
      accounts = nil
      self.error = mailText("mail.accountsError")
    }
  }
}

private struct ClientsMailInbox: View {
  let api: ChatAPI
  let route: ClientsMailRoute
  let account: ChatValue
  let revision: Int
  let navigate: (String) -> Void
  @State private var search = ""
  @State private var submitted = ""
  @State private var cursors: [String] = []
  @State private var result: ChatValue?
  @State private var error: String?
  @State private var retry = 0
  @State private var folders: [ChatValue]?
  @State private var folderError: String?
  @State private var folderAttempt = 0
  @State private var chooseFolder = false
  private var unread: Bool { route.query["filter"] == "unread" }
  private var requestPath: String {
    var params = ["pageSize": "25"]
    if !submitted.isEmpty { params["query"] = submitted }
    if unread { params["unreadOnly"] = "true" }
    params["cursor"] = cursors.last
    return route.path(route.endpoint + "/threads", params)
  }
  var body: some View {
    List {
      if route.source == "mailbox" {
        Button {
          chooseFolder = true
        } label: { Label(route.folder ?? mailText("inbox"), systemImage: "folder") }
      }
      Picker(mailText("mail.filter"), selection: Binding(get: { unread }, set: { selection in
        cursors = []
        navigate(route.path(route.base, selection ? ["filter": "unread"] : [:]))
      })) {
        Text(mailText("mail.all")).tag(false)
        Text(mailText("mail.unread")).tag(true)
      }.pickerStyle(.segmented)
      if let error {
        Text(error)
        Button(mailText("mail.tryAgain")) { retry += 1 }
      } else if let result {
        if result["items"].items.isEmpty {
          Text(mailText(!submitted.isEmpty ? "mail.emptySearch" : unread ? "mail.emptyUnread" : "mail.emptyAll"))
        }
        ForEach(result["items"].items, id: \.id) { row in
          Button {
            navigate(route.path(route.base + "/threads/" + ClientsMailRoute.encode(row.id), unread ? ["filter": "unread"] : [:]))
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              HStack {
                if row["unread"].yes { Image(systemName: "circle.fill").font(.caption2).accessibilityLabel(mailText("mail.unread")) }
                Text(row["from"].text).lineLimit(1)
                Spacer()
                if row["hasAttachments"].yes { Image(systemName: "paperclip").accessibilityLabel(mailText("mail.hasAttachments")) }
              }
              Text(row["subject"].text.isEmpty ? mailText("mail.noSubject") : row["subject"].text)
                .fontWeight(row["unread"].yes ? .bold : .regular)
              if let date = ClientsMailDate.parse(row["receivedAt"].text) {
                Text(date.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary)
              }
              Text(row["snippet"].text).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
          }
        }
        if !cursors.isEmpty { Button(mailText("mail.previous")) { cursors.removeLast() } }
        if !result["nextCursor"].text.isEmpty { Button(mailText("mail.next")) { cursors.append(result["nextCursor"].text) } }
      } else { ProgressView() }
    }
    .searchable(text: $search, prompt: mailText("mail.search"))
    .onSubmit(of: .search) { cursors = []; submitted = search.trimmingCharacters(in: .whitespacesAndNewlines) }
    .onChange(of: search) { _, text in if text.isEmpty { cursors = []; submitted = "" } }
    .sheet(isPresented: $chooseFolder) {
      NavigationStack {
        List {
          if let folderError {
            Text(folderError)
            Button(mailText("mail.tryAgain")) { folderAttempt += 1 }
          } else if let folders {
            ForEach(folders, id: \.id) { folder in
              Button(folder["name"].text) {
                chooseFolder = false
                var query = ["folder": folder.id]
                if unread { query["filter"] = "unread" }
                navigate(route.path(route.base, query))
              }
            }
          } else { ProgressView() }
        }
        .navigationTitle(mailText("folder"))
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(mailText("setup.cancel")) { chooseFolder = false } } }
        .task(id: folderAttempt) {
          folders = nil
          folderError = nil
          do {
            let result = try await api.get("/api/v1/identity/accounts/" + ClientsMailRoute.encode("mailbox:" + account.id) + "/mail-automation")
            try Task.checkCancellation()
            folders = result["folders"].items
          } catch { if !Task.isCancelled { folderError = error.localizedDescription } }
        }
      }
    }
    .task(id: [requestPath, String(revision), String(retry)]) {
      result = nil
      error = nil
      do {
        let page = try await api.get(requestPath)
        guard !Task.isCancelled, api.isActive else { return }
        result = page
      } catch { if !Task.isCancelled { self.error = mailText("mail.loadMailboxError") } }
    }
  }
}
