import AuthenticationServices
import NessieUI
import OSLog
import SwiftUI

/// Connect an account, then choose which of its containers feeds this board.
struct ProjectSourceConnect: View {
  @ObservedObject var store: BoardSettingsStore
  /// Only this tool is offered when a link asked for it.
  let provider: String
  let connected: (String) -> Void

  @Environment(\.webAuthenticationSession) private var browser
  @State private var phase: NessieLoadPhase<Ways> = .loading
  @State private var connectionID = ""
  @State private var containers: [ChatValue] = []
  @State private var containerKey = ""
  @State private var keyProvider = ""
  @State private var values: [String: String] = [:]
  @State private var failure: String?
  @State private var busy = false

  private struct Ways {
    let providers: [ChatValue]
    let connections: [ChatValue]
  }

  private static let base = "/api/v1/tasks/board-sources"

  var body: some View {
    NessieLoadState(phase, skeleton: .detail, retry: { Task { await read() } }, content: { ways in
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        Text(projectsText("sourceSettings.connectDescription"))
          .nessieText(.footnote, .inkMuted).nessiePageMargin()
        if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
        if ways.providers.isEmpty && ways.connections.isEmpty {
          NessieEmptyState(
            projectsText("sourceSettings.noToolsTitle"), message: projectsText("sourceSettings.noToolsBody"),
            icon: .link)
        } else if let entry = ways.providers.first(where: { $0["provider"].text == keyProvider }) {
          keyForm(entry)
        } else {
          accounts(ways)
        }
      }
    })
    .task { await read() }
  }

  @ViewBuilder private func keyForm(_ entry: ChatValue) -> some View {
    let form = entry["apiKeyForm"]
    let github = keyProvider == "github"
    ForEach(form["fields"].items, id: \.self) { field in
      let key = field["key"].text
      let token = github && key == "token"
      let label = token ? projectsText("sourceSettings.githubTokenLabel") : field["label"].text
      NessieFormField(label, help: token ? projectsText("sourceSettings.githubTokenHelp") : field["help"].text) {
        input(field, key: key, label: label)
      }
      .nessiePageMargin()
    }
    if let url = URL(string: form["createUrl"].text) {
      NessieSection(projectsText("sourceSettings.makeOneAt")) {
        Link(destination: url) {
          NessieRowLayout {
            NessieIcon(.link, size: .md, role: .accent)
          } content: {
            Text(github ? projectsText("sourceSettings.githubTokenCreate") : form["createLabel"].text)
              .nessieText(.body, .ink)
          } trailing: {
            EmptyView()
          }
        }
      }
    }
    NessieButton(
      projectsText("sourceSettings.connectProvider", ["provider": projectsProviderName(keyProvider)]),
      variant: .primary, fullWidth: true, isLoading: busy
    ) { Task { await submitKey() } }
      .nessiePageMargin()
    NessieButton(projectsText("common.back"), variant: .plain, fullWidth: true) { leaveKeyForm() }
      .nessiePageMargin()
  }

  @ViewBuilder private func input(_ field: ChatValue, key: String, label: String) -> some View {
    let text = Binding(get: { values[key] ?? "" }, set: { values[key] = $0 })
    let placeholder = field["placeholder"].text.isEmpty ? label : field["placeholder"].text
    let kind = field["kind"].text
    NessieTextField(placeholder, text: text, isSecure: kind == "secret")
      .secretOnScreen(kind == "secret" && !text.wrappedValue.isEmpty)
      .keyboardType(kind == "email" ? .emailAddress : kind == "url" ? .URL : .default)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
  }

  @ViewBuilder private func accounts(_ ways: Ways) -> some View {
    NessieFormField(projectsText("sourceSettings.account"), help: projectsText("sourceSettings.accountHelp")) {
      if ways.connections.isEmpty {
        Text(projectsText("sourceSettings.noAccount")).nessieText(.body, .inkMuted)
      } else {
        NessieSelect(
          projectsText("sourceSettings.account"),
          selection: Binding(get: { connectionID }, set: { next in Task { await choose(next) } }),
          options: ways.connections.map {
            NessieOption(
              $0.id, projectsProviderName($0["provider"].text) + " · " + $0["externalAccountId"].text)
          })
      }
    }
    .nessiePageMargin()
    NessieSection {
      ForEach(ways.providers, id: \.self) { entry in
        let name = projectsProviderName(entry["provider"].text)
        if entry["apiKeyForm"] != .null {
          let words = entry["provider"].text != "github" ? "sourceSettings.providerWithKey"
            : ways.connections.isEmpty
              ? "sourceSettings.providerWithToken" : "sourceSettings.anotherProviderWithToken"
          NessieListRow(projectsText(words, ["provider": name]), accessory: .chevron) {
            failure = nil
            values = [:]
            keyProvider = entry["provider"].text
          }
        }
        if entry["methods"].items.contains(.string("oauth")) {
          NessieListRow(
            projectsText("sourceSettings.signInProvider", ["provider": name]), accessory: .chevron
          ) { Task { await signIn(entry["provider"].text) } }
        }
      }
    }
    if !connectionID.isEmpty {
      NessieFormField(projectsText("sourceSettings.whatToBringIn")) {
        NessieSelect(
          projectsText("sourceSettings.choose"), selection: $containerKey,
          options: [NessieOption("", projectsText("sourceSettings.choose"))]
            + containers.map {
              NessieOption($0["key"].text, projectsDetails($0["label"].text, $0["hint"].text))
            })
      }
      .nessiePageMargin()
      NessieButton(
        projectsText("sourceSettings.addSource"), variant: .primary, fullWidth: true, isLoading: busy
      ) { Task { await attach() } }
        .disabled(containerKey.isEmpty)
        .nessiePageMargin()
    }
  }

  private func leaveKeyForm() {
    keyProvider = ""
    values = [:]
    failure = nil
  }

  @MainActor private func read() async {
    do {
      async let providersRead = store.api.get(Self.base + "/providers", forceNetwork: true)
      async let connectionsRead = store.api.get(Self.base + "/connections", forceNetwork: true)
      let providers = try await providersRead.items.filter { provider.isEmpty || $0["provider"].text == provider }
      let connections = try await connectionsRead.items.filter {
        $0["isOwnedByViewer"].yes && $0["status"].text == "active"
          && (provider.isEmpty || $0["provider"].text == provider)
      }
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(Ways(providers: providers, connections: connections))
      if connectionID.isEmpty, let first = connections.first { await choose(first.id) }
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      ProjectWriter.log.notice("Ways to connect were not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("boardSettings.sourcesError"))
    }
  }

  @MainActor private func choose(_ id: String) async {
    connectionID = id
    containerKey = ""
    containers = []
    guard !id.isEmpty else { return }
    do {
      let read = try await store.api.get(
        Self.base + "/connections/" + ClientsLink.segment(id) + "/containers", forceNetwork: true)
      guard connectionID == id, store.api.isActive else { return }
      containers = read.items
    } catch {
      ProjectWriter.log.notice("Containers were not read: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("sourceSettings.attachError")
    }
  }

  @MainActor private func submitKey() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    failure = nil
    do {
      let made = try await store.api.get(
        Self.base + "/connections/" + ClientsLink.segment(keyProvider) + "/api-key", "POST", ["values": values])
      // The key is not kept a moment longer than the request needed it.
      leaveKeyForm()
      await read()
      await choose(made["connectionId"].text)
    } catch let refused as ChatFailure {
      failure = refused.localizedDescription
    } catch {
      ProjectWriter.log.notice("A key was not checked: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("sourceSettings.keyError")
    }
  }

  /// The sign-in happens in the system browser and comes back to this app. Only a return carrying the state
  /// value started here is believed; closing the browser reads the accounts again.
  @MainActor private func signIn(_ tool: String) async {
    failure = nil
    let identity = ClientsConnections.appIdentity()
    let state = UUID().uuidString.lowercased()
    do {
      let started = try await store.api.get(
        Self.base + "/connections/" + ClientsLink.segment(tool) + "/start", "POST",
        ["nativeReturn": ["app": identity.app, "transport": "session", "state": state]])
      guard store.api.isActive, let url = URL(string: started["authorizeUrl"].text), url.scheme == "https"
      else { throw ChatFailure(message: projectsText("sourceSettings.signInError")) }
      let back = try await browser.authenticate(using: url, callbackURLScheme: identity.scheme)
      guard ClientsConnections.validCallback(back, scheme: identity.scheme, provider: tool, state: state),
        URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems?
          .contains(where: { $0.name == "connected" }) == true
      else { throw ChatFailure(message: projectsText("sourceSettings.signInError")) }
    } catch let closed as ASWebAuthenticationSessionError where closed.code == .canceledLogin {
      ProjectWriter.log.debug("The sign-in page was closed")
    } catch {
      ProjectWriter.log.notice("A sign-in did not finish: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("sourceSettings.signInError")
      return
    }
    await read()
  }

  @MainActor private func attach() async {
    guard !busy, let container = containers.first(where: { $0["key"].text == containerKey }) else { return }
    busy = true
    defer { busy = false }
    failure = nil
    do {
      let source = try await store.api.get(store.projectPath + "/sources", "POST", [
        "boardId": store.boardID, "connectionId": connectionID, "container": container["container"].wire,
        "name": container["label"].text
      ])
      store.revision += 1
      connected(source.id)
    } catch {
      ProjectWriter.log.notice("A source was not added: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("sourceSettings.attachError")
    }
  }
}
