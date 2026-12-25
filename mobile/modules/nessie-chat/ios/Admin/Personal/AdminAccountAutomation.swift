import NessieUI
import SwiftUI

/// Which agent reads new mail, for the whole mailbox and for each folder that differs.
struct AdminAccountAutomation: View {
  let session: AdminSession
  let accountID: String

  private var path: String { adminAccountsPath + "/" + adminSegment(accountID) + "/mail-automation" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settingsConnections.mailAutomation.description"))
      AdminPersonalLoad(
        key: "mail-automation", failure: adminText("settingsConnections.accountPage.loadError"),
        load: { try await session.get(path) }
      ) { data in
        AdminMailRouting(session: session, path: path, initial: data)
      }
    }
  }
}

private struct AdminReader: Identifiable {
  let id: String
  let name: String
}

struct AdminRoutingValues: Equatable {
  var defaultAction: String
  var folderActions: [String: String]
  var readers: [String]

  init(_ settings: ChatValue) {
    defaultAction = settings["defaultAction"].text
    var folders: [String: String] = [:]
    if case .object(let stored) = settings["folderActions"] {
      for (folder, action) in stored { folders[folder] = action.text }
    }
    folderActions = folders
    readers = settings["inboxAgentIds"].items.map(\.text)
  }

  var body: [String: Any] {
    ["defaultAction": defaultAction, "folderActions": folderActions, "inboxAgentIds": readers]
  }
}

struct AdminMailRouting: View {
  let session: AdminSession
  let path: String
  let initial: ChatValue
  @StateObject var runner = AdminPersonalRunner()
  @State var saved: ChatValue?
  @State var routing: AdminRoutingValues?
  @State var added: [String] = []
  @State var adding = false

  private var settings: ChatValue { saved ?? initial }
  private var shown: AdminRoutingValues { routing ?? AdminRoutingValues(settings) }
  private var disabled: Bool { !settings["canManage"].yes || runner.isBusy }
  private var folders: [ChatValue] { settings["folders"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalProblem(message: runner.error)
      NessieSection {
        picker(
          adminText("settingsConnections.mailAutomation.default"), selected: shown.defaultAction,
          inherits: false
        ) { action in
          var next = shown
          next.defaultAction = action
          save(next)
        }
      }
      stateRow(shown.defaultAction)
      readers
      folderList
      AdminPersonalHint(text: adminText("settingsConnections.mailAutomation.permissionHint"))
      responder
    }
  }

  private func picker(
    _ title: String, selected: String, inherits: Bool, choose: @escaping (String) -> Void
  ) -> some View {
    AdminRoutingPicker(
      title: title, selected: selected, inherits: inherits, agents: settings["agents"].items,
      stateName: settings["readerStates"][selected]["name"].text, disabled: disabled, choose: choose)
  }

  @ViewBuilder private func stateRow(_ choice: String) -> some View {
    let state = settings["readerStates"][choice]
    let status = state["status"].text
    if !status.isEmpty && status != "active" {
      let trigger = state["triggerId"].text
      NessieSection {
        NessieListRow(
          statusWord(status), accessory: trigger.isEmpty ? .none : .chevron, destructive: true, titleLines: 3
        ) {
          if !trigger.isEmpty { session.open("/admin/automations/triggers/" + adminSegment(trigger)) }
        }
      }
    }
  }

  private func statusWord(_ status: String) -> String {
    switch status {
    case "removed": return adminText("triggers.detail.ticketTriggerRemoved")
    case "needs_reauthorization": return adminText("triggers.status.needsReauthorization")
    case "paused": return adminText("triggers.status.paused")
    default: return adminText("triggers.status.error")
    }
  }

  private var inbox: ChatValue? {
    folders.first { folder in
      folder["inbox"] == .null ? folder.id.uppercased() == "INBOX" : folder["inbox"].yes
    }
  }

  @ViewBuilder private var readers: some View {
    let agents = settings["agents"].items.map { AdminReader(id: $0.id, name: $0["name"].text) }
    let retired = shown.readers.compactMap { id -> AdminReader? in
      let name = settings["readerStates"][id]["name"].text
      return !name.isEmpty && !agents.contains { $0.id == id } ? AdminReader(id: id, name: name) : nil
    }
    let listed = agents + retired
    if let inbox, !listed.isEmpty {
      let override = shown.folderActions[inbox.id].map { $0 != "inherit" } ?? false
      NessieSection(
        adminText("settingsConnections.mailAutomation.inboxReaders"),
        footer: override ? adminText("settingsConnections.mailAutomation.inboxOverride") : nil
      ) {
        ForEach(listed) { agent in
          let checked = shown.readers.contains(agent.id)
          NessieSwitchRow(
            agent.name, isOn: Binding(get: { checked }, set: { _ in toggle(agent.id) })
          )
          .disabled(disabled || override || (!checked && shown.readers.count >= 20))
        }
      }
      ForEach(shown.readers, id: \.self) { stateRow($0) }
    }
  }

  @ViewBuilder private var folderList: some View {
    let listed = folders.filter { shown.folderActions[$0.id] != nil || added.contains($0.id) }
    let unlisted = folders.filter { folder in !listed.contains { $0.id == folder.id } }
    if !listed.isEmpty {
      NessieSection {
        ForEach(listed, id: \.id) { folder in
          picker(
            folder["name"].text, selected: shown.folderActions[folder.id] ?? fallback(folder), inherits: true
          ) { choose(folder, $0) }
        }
      }
    }
    if !disabled && !unlisted.isEmpty {
      let title = adminText("settingsConnections.mailAutomation.differentForFolder")
      NessieButtonRow {
        NessieButton(title, icon: .plus) { adding = true }
      }
      .nessiePageMargin()
      .nessieSelectSheet(
        title, isPresented: $adding, options: unlisted.map { NessieOption($0.id, $0["name"].text) },
        selection: Binding<String?>(get: { nil }, set: { if let next = $0 { added.append(next) } }),
        emptyTitle: adminText("settingsConnections.mailAutomation.add"))
    }
  }

  @ViewBuilder private var responder: some View {
    let responder = settings["clientsResponder"]
    if responder != .null {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.mailAutomation.manageClients"),
          subtitle: adminText(
            "settingsConnections.mailAutomation.clientsResponder", ["name": responder["name"].text]),
          accessory: .chevron, subtitleLines: 6
        ) { session.open(responder["settingsUrl"].text) }
      }
    }
  }

  private func fallback(_ folder: ChatValue) -> String {
    folder["excluded"].yes ? "none" : "inherit"
  }

  private func choose(_ folder: ChatValue, _ action: String) {
    added.removeAll { $0 == folder.id }
    var next = shown
    if action == fallback(folder) {
      guard next.folderActions[folder.id] != nil else { return }
      next.folderActions[folder.id] = nil
    } else {
      next.folderActions[folder.id] = action
    }
    save(next)
  }

  private func toggle(_ agentID: String) {
    var next = shown
    if next.readers.contains(agentID) {
      next.readers.removeAll { $0 == agentID }
    } else {
      next.readers.append(agentID)
    }
    save(next)
  }

  /// The choice shows at once; a refused save draws back what the server holds.
  private func save(_ next: AdminRoutingValues) {
    guard next != shown, !runner.isBusy else { return }
    routing = next
    runner.run(failure: adminText("settingsConnections.mailSync.saveError"), reload: false) {
      do {
        saved = try await session.put(path, next.body)
        routing = nil
      } catch {
        routing = nil
        throw error
      }
    }
  }
}

/// One routing choice as a row that opens the list of readers.
struct AdminRoutingPicker: View {
  let title: String
  let selected: String
  let inherits: Bool
  let agents: [ChatValue]
  let stateName: String
  let disabled: Bool
  let choose: (String) -> Void
  @State var choosing = false

  private var options: [NessieOption<String>] {
    var options: [NessieOption<String>] = []
    if inherits {
      options.append(NessieOption("inherit", adminText("settingsConnections.mailAutomation.inherit")))
    }
    options.append(NessieOption("none", adminText("settingsConnections.mailAutomation.none")))
    return options + agents.map { NessieOption($0.id, $0["name"].text) }
  }

  private var current: String {
    if let option = options.first(where: { $0.value == selected }) { return option.title }
    return stateName.isEmpty ? adminText("settingsConnections.mailAutomation.none") : stateName
  }

  var body: some View {
    NessieListRow(title, subtitle: current, accessory: disabled ? .none : .chevron) {
      if !disabled { choosing = true }
    }
    .nessieSelectSheet(
      title, isPresented: $choosing, options: options,
      selection: Binding<String?>(get: { selected }, set: { if let next = $0 { choose(next) } }),
      emptyTitle: title)
  }
}
