import SwiftUI

func settingsText(_ key: String) -> String { localizedText(key, table: "ClientsSettings") }

func settingsSegment(_ value: String) -> String {
  ClientsLink.segment(value)
}

extension ChatValue {
  var settingsJSON: Any {
    switch self {
    case .object(let object): return object.mapValues(\.settingsJSON)
    case .array(let array): return array.map(\.settingsJSON)
    case .string(let string): return string
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}

@MainActor
final class SettingsRequest: ObservableObject {
  @Published var pending = false
  @Published var problem = ""
  func run(_ action: @MainActor () async throws -> Void) async {
    guard !pending else { return }
    pending = true
    problem = ""
    defer { pending = false }
    do { try await action() }
    catch { if !Task.isCancelled { problem = error.localizedDescription } }
  }
}

struct SettingsStatus: View {
  @ObservedObject var request: SettingsRequest
  let retry: () -> Void
  var body: some View {
    if request.pending { ProgressView() }
    if !request.problem.isEmpty {
      Text(request.problem).foregroundStyle(.red)
      Button(settingsText("commsOutbox.history.retry"), action: retry)
    }
  }
}

struct ClientsSettingsPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    let url = URLComponents(string: route)
    Group {
      switch url?.path {
      case "/comms/crm-settings":
        ThemedList {
          Button(settingsText("shell.adminNav.adminNavigation.items.clientSalesLifecycle")) { navigate("/comms/sales-lifecycle") }
          Button(settingsText("shell.adminNav.adminNavigation.items.deepCrmConnection")) { navigate("/admin/apps/deep-crm") }
        }
        .navigationTitle(settingsText("shell.adminNav.adminNavigation.items.customerRecords"))
        .onAppear {
          if url?.queryItems?.contains(where: { $0.name == "provider" }) == true { navigate("/admin/apps/deep-crm") }
        }
      case "/comms/saved-replies": SettingsReplies(api: api, navigate: navigate)
      case "/comms/email-tracking": SettingsTracking(api: api)
      case "/comms/sales-lifecycle": SettingsLifecycle(api: api)
      case "/comms/translation-settings": SettingsTranslation(api: api)
      default:
        SettingsFields(api: api, kind: url?.path.components(separatedBy: "/").last ?? "contacts",
          team: url?.queryItems?.first(where: { $0.name == "team" })?.value ?? "",
          object: url?.queryItems?.first(where: { $0.name == "object" })?.value ?? "", navigate: navigate)
      }
    }.id(route + api.generation + api.teamID)
  }
}

private struct SettingsTracking: View {
  let api: ChatAPI
  @StateObject private var request = SettingsRequest()
  @State private var settings = ChatValue.null
  private let path = "/api/v1/comms/outbox/tracking"
  var body: some View {
    ThemedForm {
      if settings != .null {
        Section {
          ClientsOptimisticToggle(title: settingsText("commsOutbox.tracking.label"), value: settings["enabled"].yes,
            refused: request.problem.isEmpty ? nil : request.problem, change: { enabled in
              Task { await request.run { settings = try await api.get(path, "PATCH", ["enabled": enabled]) } }
            }).disabled(!settings["canManage"].yes || request.pending)
        } footer: { Text(settingsText("commsOutbox.tracking.policy")) }
        if !settings["canManage"].yes { Text(settingsText("commsOutbox.tracking.adminOnly")) }
      }
      SettingsStatus(request: request) { Task { await load() } }
    }.navigationTitle(settingsText("commsOutbox.tracking.title")).task { await load() }
  }
  private func load() async {
    await request.run { settings = try await api.get(path) }
  }
}
