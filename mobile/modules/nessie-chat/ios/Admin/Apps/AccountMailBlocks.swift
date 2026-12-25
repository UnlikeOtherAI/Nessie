import NessieUI
import SwiftUI

/// How often a mailbox is checked for missed mail.
struct AccountMailSync: View {
  let session: AdminSession
  let accountID: String

  private var path: String { "/api/v1/identity/accounts/\(adminSegment(accountID))/mail-sync" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: adminText("settingsConnections.mailSync.description"))
      AppsRead(
        session, key: "sync-\(accountID)",
        fallback: adminText("settingsConnections.accountPage.loadError")
      ) {
        try await session.get(path)
      } content: { data, _ in
        if data["canManage"].yes {
          AccountPollInterval(session: session, path: path, settings: data)
        } else {
          let minutes = data["pollIntervalMinutes"].appsMissing ? 10 : data["pollIntervalMinutes"].count
          NessieSection {
            NessieListRow(
              adminText("settingsConnections.mailSync.everyMinutes", ["minutes": String(minutes)]))
          }
        }
      }
    }
  }
}

/// The interval saves once the person stops typing.
private struct AccountPollInterval: View {
  let session: AdminSession
  let path: String
  let settings: ChatValue

  @State private var value = ""
  @State private var saved: String?
  @State private var state = NessieSaveState.idle
  @State private var turn = 0

  private var minutes: Int?? {
    let typed = value.trimmingCharacters(in: .whitespaces)
    if typed.isEmpty { return .some(nil) }
    guard let number = Int(typed), number >= 1, number <= 1440 else { return nil }
    return .some(number)
  }

  var body: some View {
    let held = minutes == nil
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(
        adminText("settingsConnections.mailSync.interval"),
        help: held ? nil : adminText("settingsConnections.mailSync.defaultHint"),
        error: held ? adminText("settingsConnections.mailSync.defaultHint") : nil
      ) {
        NessieTextField("10", text: $value, hasError: held)
          .keyboardType(.numberPad)
      }
      NessieSaveStatus(state) { turn += 1 }
      if state == .failed {
        NessieNotice(adminText("settingsConnections.mailSync.saveError"), tone: .danger)
      }
    }
    .nessiePageMargin()
    .task {
      guard saved == nil else { return }
      let stored = settings["pollIntervalMinutes"]
      let text = stored.appsMissing ? "" : String(stored.count)
      saved = text
      value = text
    }
    .task(id: "\(value):\(turn)") { await save() }
  }

  private func save() async {
    let typed = value.trimmingCharacters(in: .whitespaces)
    guard let saved, typed != saved, let next = minutes else { return }
    do {
      try await Task.sleep(nanoseconds: 900_000_000)
      state = .saving
      var body: [String: Any] = [:]
      if let next { body["pollIntervalMinutes"] = next } else { body["pollIntervalMinutes"] = NSNull() }
      try await session.put(path, body)
      self.saved = typed
      state = .saved
    } catch is CancellationError {
      return
    } catch {
      state = .failed
    }
  }
}

/// Which agent reads new mail: the whole mailbox first, then the folders that differ from it.
struct AccountMailAutomation: View {
  let session: AdminSession
  let accountID: String

  private var path: String { "/api/v1/identity/accounts/\(adminSegment(accountID))/mail-automation" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: adminText("settingsConnections.mailAutomation.description"))
      AppsRead(
        session, key: "automation-\(accountID)",
        fallback: adminText("settingsConnections.accountPage.loadError")
      ) {
        try await session.get(path)
      } content: { data, _ in
        AccountMailRouting(session: session, path: path, settings: data)
      }
    }
  }
}

private struct AccountMailRouting: View {
  let session: AdminSession
  let path: String
  let settings: ChatValue

  @State private var defaultAction = ""
  @State private var folderActions: [String: String] = [:]
  @State private var readers: [String] = []
  @State private var added: [String] = []
  @State private var seeded = false
  @State private var state = NessieSaveState.idle

  private var disabled: Bool { !settings["canManage"].yes }
  private var folders: [ChatValue] { settings["folders"].items }
  private var agents: [ChatValue] { settings["agents"].items }
  private var inbox: ChatValue? {
    folders.first { $0["inbox"].appsBool ?? ($0.id.uppercased() == "INBOX") }
  }
  private var inboxOverride: Bool {
    guard let inbox, let action = folderActions[inbox.id] else { return false }
    return action != "inherit"
  }

  var body: some View {
    let listed = folders.filter { folderActions[$0.id] != nil || added.contains($0.id) }
    let unlisted = folders.filter { folder in !listed.contains { $0.id == folder.id } }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      picker(
        key: "default", label: adminText("settingsConnections.mailAutomation.default"),
        selection: defaultAction, inherit: false
      ) { action in
        if action != "inherit" && action != defaultAction {
          defaultAction = action
          write()
        }
      }
      if inbox != nil && !readerChoices.isEmpty { inboxReaders }
      ForEach(listed, id: \.id) { folder in
        picker(
          key: folder.id, label: folder["name"].text,
          selection: folderActions[folder.id] ?? folderDefault(folder), inherit: true
        ) { choose(folder, $0) }
      }
      if !disabled && !unlisted.isEmpty { addFolder(unlisted) }
      AppsProse(text: adminText("settingsConnections.mailAutomation.permissionHint"))
      responder
      NessieSaveStatus(state) { write() }.nessiePageMargin()
      if state == .failed {
        AppsFailure(message: adminText("settingsConnections.mailSync.saveError"))
      }
    }
    .task {
      guard !seeded else { return }
      seed()
    }
  }

  private func seed() {
    defaultAction = settings["defaultAction"].text
    if case .object(let entries) = settings["folderActions"] {
      folderActions = entries.mapValues(\.text)
    } else {
      folderActions = [:]
    }
    readers = settings["inboxAgentIds"].appsStrings
    seeded = true
  }

  private func folderDefault(_ folder: ChatValue) -> String {
    folder["excluded"].yes ? "none" : "inherit"
  }

  private func stateName(_ agentID: String) -> String? {
    settings["readerStates"][agentID]["name"].appsText
  }

  private var readerChoices: [ChatValue] {
    let extra = readers.filter { id in
      stateName(id) != nil && !agents.contains { $0.id == id }
    }
    return agents + extra.map { .object(["id": .string($0), "name": .string(stateName($0) ?? "")]) }
  }

  private func choices(selection: String, inherit: Bool) -> [NessieOption<String>] {
    var options: [NessieOption<String>] = []
    if inherit {
      options.append(NessieOption("inherit", adminText("settingsConnections.mailAutomation.inherit")))
    }
    options.append(NessieOption("none", adminText("settingsConnections.mailAutomation.none")))
    options += agents.map { NessieOption($0.id, $0["name"].text) }
    let known = selection == "none" || selection == "inherit" || agents.contains { $0.id == selection }
    if !known && !selection.isEmpty {
      let name = stateName(selection) ?? adminText("settingsConnections.mailAutomation.none")
      options.insert(NessieOption(selection, name), at: 0)
    }
    return options
  }

  private func picker(
    key: String, label: String, selection: String, inherit: Bool, choose: @escaping (String) -> Void
  ) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      let options = choices(selection: selection, inherit: inherit)
      if disabled {
        NessieValueRow(label, value: options.first { $0.value == selection }?.title ?? "")
      } else {
        NessieFormField(label) {
          NessieSelect(label, selection: Binding(get: { selection }, set: choose), options: options)
        }
        .nessiePageMargin()
      }
      readerState(selection)
    }
  }

  /// Why a chosen reader is not reading, with the trigger that says more.
  @ViewBuilder private func readerState(_ agentID: String) -> some View {
    let status = settings["readerStates"][agentID]
    if let word = status["status"].appsText, word != "active" {
      let trigger = status["triggerId"].appsText
      NessieSection {
        NessieListRow(
          stateLabel(word), accessory: trigger == nil ? .none : .chevron, destructive: true, titleLines: 3,
          action: trigger.map { id in
            { session.open("/admin/automations/triggers/\(adminSegment(id))") }
          })
      }
    }
  }

  private func stateLabel(_ word: String) -> String {
    switch word {
    case "removed": return adminText("triggers.detail.ticketTriggerRemoved")
    case "needs_reauthorization": return adminText("triggers.status.needsReauthorization")
    case "paused": return adminText("triggers.status.paused")
    default: return adminText("triggers.status.error")
    }
  }

  private var inboxReaders: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("settingsConnections.mailAutomation.inboxReaders"))
      if inboxOverride {
        AppsProse(text: adminText("settingsConnections.mailAutomation.inboxOverride"))
      }
      NessieSection {
        ForEach(readerChoices, id: \.id) { agent in
          let checked = readers.contains(agent.id)
          NessieSwitchRow(
            agent["name"].text,
            isOn: Binding(get: { checked }, set: { _ in toggle(agent.id) })
          )
          .disabled(disabled || inboxOverride || (!checked && readers.count >= 20))
        }
      }
      ForEach(readers, id: \.self) { id in readerState(id) }
    }
  }

  private func addFolder(_ unlisted: [ChatValue]) -> some View {
    var options = [NessieOption("", adminText("settingsConnections.mailAutomation.add"))]
    options += unlisted.map { NessieOption($0.id, $0["name"].text) }
    let label = adminText("settingsConnections.mailAutomation.differentForFolder")
    return NessieFormField(label) {
      NessieSelect(
        label,
        selection: Binding(
          get: { "" },
          set: { id in
            if !id.isEmpty { added.append(id) }
          }),
        options: options)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var responder: some View {
    let responder = settings["clientsResponder"]
    if !responder.appsMissing {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.mailAutomation.manageClients"),
          subtitle: adminText(
            "settingsConnections.mailAutomation.clientsResponder", ["name": responder["name"].text]),
          accessory: .chevron, subtitleLines: 8
        ) {
          session.open(responder["settingsUrl"].text)
        }
      }
    }
  }

  private func choose(_ folder: ChatValue, _ action: String) {
    added.removeAll { $0 == folder.id }
    if action == folderDefault(folder) {
      guard folderActions[folder.id] != nil else { return }
      folderActions[folder.id] = nil
    } else {
      guard folderActions[folder.id] != action else { return }
      folderActions[folder.id] = action
    }
    write()
  }

  private func toggle(_ agentID: String) {
    if disabled || inboxOverride { return }
    if let index = readers.firstIndex(of: agentID) {
      readers.remove(at: index)
    } else {
      guard readers.count < 20 else { return }
      readers.append(agentID)
    }
    write()
  }

  private func write() {
    let body: [String: Any] = [
      "defaultAction": defaultAction, "folderActions": folderActions, "inboxAgentIds": readers,
    ]
    state = .saving
    Task {
      do {
        try await session.put(path, body)
        state = .saved
      } catch {
        state = .failed
        seed()
      }
    }
  }
}
