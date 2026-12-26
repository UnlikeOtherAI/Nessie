import NessieUI
import SwiftUI

/// The person's own Nessie, first among their helpers.
struct FamilyNessieCard: View {
  let screen: FamilyScreen

  @State private var opening = false
  @State private var error: String?

  var body: some View {
    let name = familyHomeText("shell.helpers.nessie")
    NessieSection {
      NessieListRow(
        name, subtitle: familyHomeText("helpers.nessie.job"),
        leading: .avatar(FamilyArt.nessieAvatar(name)))
      NessieButton(
        familyHomeText("helpers.card.chat"), icon: .message, variant: .primary, fullWidth: true, isLoading: opening
      ) { open(name) }
      .accessibilityLabel(familyHomeText("helpers.card.chatWith", ["name": name]))
      .nessiePageMargin()
      if let error { FamilyRefusalLine(text: error) }
    }
  }

  private func open(_ name: String) {
    guard !opening else { return }
    opening = true
    error = nil
    Task { @MainActor in
      defer { opening = false }
      do {
        let channel = try await FamilyAssistant.chat(screen.api).id
        guard !Task.isCancelled, screen.api.isActive else { return }
        screen.navigate(FamilyRoute.conversation(channel))
      } catch {
        guard !Task.isCancelled, screen.api.isActive else { return }
        self.error = familyHomeText("helpers.card.chatFailed", ["name": name])
      }
    }
  }
}

/// One hired helper: who it is, what it may do, the reader's own switch for its emails, Chat and,
/// for a parent, rename and remove.
struct FamilyHelperCard: View {
  let screen: FamilyScreen
  let helper: FamilyHelper
  let parent: Bool
  let changed: () -> Void

  @State private var opening = false
  @State private var error: String?
  @State private var renaming = false
  @State private var name = ""
  @State private var saving = false
  @State private var renameError: String?
  @State private var removing = false

  private var api: ChatAPI { screen.api }
  private var shown: String { helper.agent["name"].text }
  private var path: String { "/api/v1/agents/" + ClientsLink.segment(helper.id) }

  var body: some View {
    NessieSection {
      NessieListRow(shown, subtitle: helper.job, leading: .avatar(helper.avatar()))
      if helper.recruitKey != nil { FamilyHelperAccess(api: api, agentID: helper.id, name: shown) }
      FamilyHelperEmails(api: api, agentID: helper.id, name: shown)
      NessieButton(
        familyHomeText("helpers.card.chat"), icon: .message, variant: .primary, fullWidth: true, isLoading: opening
      ) { chat() }
      .accessibilityLabel(familyHomeText("helpers.card.chatWith", ["name": shown]))
      .nessiePageMargin()
      if parent {
        NessieLink(familyHomeText("helpers.card.rename")) {
          name = shown
          renameError = nil
          renaming = true
        }
        .accessibilityLabel(familyHomeText("helpers.card.renameNamed", ["name": shown]))
        .nessiePageMargin()
        NessieLink(familyHomeText("helpers.card.remove")) { removing = true }
          .accessibilityLabel(familyHomeText("helpers.card.removeNamed", ["name": shown]))
          .nessiePageMargin()
      }
      if let error { FamilyRefusalLine(text: error) }
    }
    .nessieSheet(
      familyHomeText("helpers.rename.title", ["name": shown]), isPresented: $renaming, size: .medium,
      confirm: NessieSheetAction(
        familyHomeText(saving ? "helpers.rename.saving" : "helpers.rename.save"),
        disabled: saving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, isLoading: saving
      ) { rename() }
    ) {
      NessieFormField(familyHomeText("helpers.rename.label"), error: renameError) {
        NessieTextField(familyHomeText("helpers.rename.label"), text: $name)
          .onChange(of: name) { _, value in
            if value.count > 80 { name = String(value.prefix(80)) }
          }
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      familyHomeText("helpers.remove.title", ["name": shown]), isPresented: $removing,
      message: familyHomeText("helpers.remove.body", ["name": shown]),
      confirmTitle: familyHomeText("helpers.remove.confirm"), cancelTitle: familyHomeText("helpers.remove.cancel")
    ) { remove() }
  }

  private func chat() {
    guard !opening else { return }
    opening = true
    error = nil
    Task { @MainActor in
      defer { opening = false }
      do {
        let channel = try await api.get(
          "/api/v1/messaging/channels/conversations", "POST", ["agentIds": [helper.id], "userIds": [String]()]
        ).id
        guard !Task.isCancelled, api.isActive else { return }
        screen.navigate(FamilyRoute.conversation(channel))
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        self.error = familyHomeText("helpers.card.chatFailed", ["name": shown])
      }
    }
  }

  private func rename() {
    let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard next != shown else {
      renaming = false
      return
    }
    saving = true
    renameError = nil
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(path, "PUT", ["name": next])
        renaming = false
        changed()
      } catch {
        guard api.isActive else { return }
        renameError = familyHomeText("helpers.rename.failed")
      }
    }
  }

  private func remove() {
    error = nil
    Task { @MainActor in
      do {
        try await api.get(path + "?deleteDocuments=true", "DELETE")
        changed()
      } catch {
        guard api.isActive else { return }
        self.error = familyHomeText("helpers.remove.failed", ["name": shown])
      }
    }
  }
}

/// What a helper may do, in the family's words.
func familyHelperAccessLabel(_ access: String) -> String {
  switch access {
  case "lists": return familyHomeText("helpers.access.lists")
  case "calendar_read": return familyHomeText("helpers.access.calendarRead")
  case "calendar_write": return familyHomeText("helpers.access.calendarWrite")
  case "browser": return familyHomeText("helpers.access.browser")
  case "email_read": return familyHomeText("helpers.access.emailRead")
  case "email_subscribers": return familyHomeText("helpers.access.emailSubscribers")
  default: return access
  }
}

/// The access its job needs, read from its setup list. Whoever may grant one has its switch,
/// which saves when pressed; anyone else sees whether it is allowed.
struct FamilyHelperAccess: View {
  let api: ChatAPI
  let agentID: String
  let name: String

  @State private var rows: [ChatValue] = []
  @State private var readFailed = false
  @State private var saving: String?
  @State private var writeFailed = false

  private var path: String { "/api/v1/agents/recruits/agents/" + ClientsLink.segment(agentID) }

  var body: some View {
    Group {
      if readFailed {
        NessieNotice(familyHomeText("helpers.access.error"), tone: .warning).nessiePageMargin()
      } else if !rows.isEmpty {
        Text(familyHomeText("helpers.access.cardHeading", ["name": name]))
          .nessieText(.labelStrong, .inkMuted)
          .nessiePageMargin()
        ForEach(rows, id: \.familyAccess) { row($0) }
        if writeFailed { FamilyRefusalLine(text: familyHomeText("helpers.access.failed")) }
      } else {
        LoadStandIn()
      }
    }
    // Every row the group grows into starts this again.
    .task { if rows.isEmpty { await load() } }
  }

  @ViewBuilder private func row(_ row: ChatValue) -> some View {
    let access = row["access"].text
    let label = familyHelperAccessLabel(access)
    let done = row["done"].yes
    let canAct = row["canAct"].yes
    let state = familyHomeText(
      done ? "helpers.access.allowed" : canAct ? "helpers.access.notAllowed" : "helpers.access.askParent")
    if canAct {
      NessieSwitchRow(
        label, detail: state, isOn: Binding(get: { done }, set: { set(access, $0) }), isBusy: saving == access)
    } else {
      NessieListRow(label, subtitle: state, titleLines: 3)
    }
  }

  private func take(_ setup: ChatValue) {
    rows = setup["items"].items.filter { $0["kind"].text == "access" }
  }

  @MainActor private func load() async {
    do {
      let setup = try await api.get(path + "/setup", forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      take(setup)
      readFailed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      readFailed = true
    }
  }

  private func set(_ access: String, _ enabled: Bool) {
    guard saving == nil else { return }
    saving = access
    writeFailed = false
    Task { @MainActor in
      defer { saving = nil }
      do {
        let setup = try await api.get(
          path + "/access/" + ClientsLink.segment(access), "PUT", ["enabled": enabled])
        guard api.isActive else { return }
        take(setup)
      } catch {
        writeFailed = api.isActive
      }
    }
  }
}

private extension ChatValue {
  var familyAccess: String { self["access"].text }
}

/// The reader's own switch for a helper's emails. Nothing shows for a helper that cannot send
/// them, unless the reader still has it on and so can switch it off.
private struct FamilyHelperEmails: View {
  let api: ChatAPI
  let agentID: String
  let name: String

  @State private var subscribed: Bool?
  @State private var saving = false
  @State private var failed = false

  private var path: String {
    "/api/v1/comms/agents/" + ClientsLink.segment(agentID) + "/email-subscription"
  }

  var body: some View {
    Group {
      if let subscribed {
        NessieSwitchRow(
          familyHomeText("helpers.emails.label", ["name": name]),
          detail: subscribed
            ? familyHomeText("helpers.emails.on") : familyHomeText("helpers.emails.off", ["name": name]),
          isOn: Binding(get: { subscribed }, set: { set($0) }), isBusy: saving)
        if failed { FamilyRefusalLine(text: familyHomeText("helpers.emails.failed")) }
      } else {
        LoadStandIn()
      }
    }
    .task { await load() }
  }

  private func take(_ state: ChatValue) {
    let isOn = state["subscribed"].yes
    subscribed = !state["unavailable"].text.isEmpty && !isOn ? nil : isOn
  }

  /// A helper whose state cannot be read shows no switch.
  @MainActor private func load() async {
    guard let state = try? await api.get(path, forceNetwork: true), !Task.isCancelled, api.isActive else { return }
    take(state)
  }

  private func set(_ value: Bool) {
    guard !saving else { return }
    saving = true
    failed = false
    Task { @MainActor in
      defer { saving = false }
      do {
        let state = try await api.get(path, "PUT", ["subscribed": value])
        guard api.isActive else { return }
        take(state)
      } catch {
        failed = api.isActive
      }
    }
  }
}
