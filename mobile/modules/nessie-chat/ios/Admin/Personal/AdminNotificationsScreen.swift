import NessieUI
import SwiftUI

private let adminPreferencesPath = "/api/auth/me/preferences"

private struct AdminPushSwitch: Identifiable {
  let id: String
  let label: String
  let detail: String
}

private func adminPushSwitches() -> [AdminPushSwitch] {
  [
    AdminPushSwitch(
      id: "pushMessages", label: adminText("settings.notifications.channelMessages"),
      detail: adminText("settings.notifications.channelMessagesDescription")),
    AdminPushSwitch(
      id: "pushMentions", label: adminText("settings.notifications.mentions"),
      detail: adminText("settings.notifications.mentionsDescription")),
    AdminPushSwitch(
      id: "pushBudgetAlerts", label: adminText("settings.notifications.budgetAlerts"),
      detail: adminText("settings.notifications.budgetPushDescription")),
    AdminPushSwitch(
      id: "pushTriggerHealth", label: adminText("settings.notifications.scheduledFailures"),
      detail: adminText("settings.notifications.scheduledFailuresDescription")),
    AdminPushSwitch(
      id: "pushAssignedWork", label: adminText("settings.notifications.assignedWork"),
      detail: adminText("settings.notifications.assignedWorkDescription")),
    AdminPushSwitch(
      id: "pushPublishedKnowledge", label: adminText("settings.notifications.publishedKnowledge"),
      detail: adminText("settings.notifications.publishedKnowledgeDescription")),
    AdminPushSwitch(
      id: "pushClientsAttention", label: adminText("settings.notifications.clientsAttention"),
      detail: adminText("settings.notifications.clientsAttentionDescription")),
    AdminPushSwitch(
      id: "pushCodingSessions", label: adminText("settings.notifications.codingSessions"),
      detail: adminText("settings.notifications.codingSessionsDescription")),
    AdminPushSwitch(
      id: "pushShowMessagePreviews", label: adminText("settings.notifications.showMessagePreviews"),
      detail: adminText("settings.notifications.showMessagePreviewsDescription")),
  ]
}

/// `/settings/notifications`: focus, push, live progress, quiet hours, supervision alerts and muted
/// conversations.
struct AdminNotificationsScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    AdminScreen(
      title: adminText("settings.notifications.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      AdminPersonalLoad(
        key: "preferences-\(runner.version)", load: { try await session.get("/api/auth/me") }
      ) { me in
        preferences(me["user"]["preferences"])
      }
      AdminPersonalProblem(message: runner.error)
      AdminNotificationsMuted(session: session)
    }
  }

  private func save(_ body: [String: Any]) {
    runner.run("preferences", failure: adminText("settings.notifications.preferencesSaveFailed")) {
      try await session.patch(adminPreferencesPath, body)
    }
  }

  private func enabled(_ preferences: ChatValue, _ key: String) -> Bool {
    let value = preferences[key]
    return value == .null || value.yes
  }

  private func flag(_ preferences: ChatValue, _ key: String) -> Binding<Bool> {
    Binding(get: { enabled(preferences, key) }, set: { save([key: $0]) })
  }

  @ViewBuilder private func preferences(_ preferences: ChatValue) -> some View {
    focus(preferences)
    push(preferences)
    AdminNotificationsLive(
      session: session, version: runner.version, allowed: flag(preferences, "pushLiveProgress"),
      isBusy: runner.isBusy, pushOn: enabled(preferences, "pushEnabled"))
    quietHours(preferences["pushQuietHours"])
    if session.viewer.isOwnerOrAdmin { supervision(preferences["supervisorAlertKinds"]) }
  }

  private func focus(_ preferences: ChatValue) -> some View {
    let on = preferences["focusModeEnabled"].yes
    return NessieSection {
      NessieSwitchRow(
        adminText("settings.notifications.pauseDistractions"),
        detail: on
          ? adminText("settings.notifications.focusEnabledDescription")
          : adminText("settings.notifications.focusDisabledDescription"),
        isOn: Binding(get: { on }, set: { save(["focusModeEnabled": $0]) }), isBusy: runner.isBusy)
    }
  }

  private func push(_ preferences: ChatValue) -> some View {
    let pushOn = enabled(preferences, "pushEnabled")
    let rows = adminPushSwitches().filter { $0.id != "pushBudgetAlerts" || session.viewer.isOwnerOrAdmin }
    return NessieSection(
      adminText("settings.notifications.push"),
      footer: adminText("settings.notifications.deliveryDescription")
    ) {
      NessieSwitchRow(
        adminText("settings.notifications.pushEnabled"), isOn: flag(preferences, "pushEnabled"),
        isBusy: runner.isBusy)
      ForEach(rows) { row in
        NessieSwitchRow(
          row.label, detail: row.detail, isOn: flag(preferences, row.id),
          isBusy: runner.isBusy || !pushOn)
      }
    }
  }

  private func clock(_ text: String) -> Date {
    let parts = text.split(separator: ":").compactMap { Int($0) }
    let hour = parts.first ?? 0
    let minute = parts.count > 1 ? parts[1] : 0
    return Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date()
  }

  private func clockText(_ date: Date) -> String {
    let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }

  private func quiet(_ stored: ChatValue, start: String? = nil, end: String? = nil, zone: String? = nil) {
    let current: [String: Any] = [
      "start": start ?? stored["start"].text,
      "end": end ?? stored["end"].text,
      "timezone": zone ?? stored["timezone"].text,
    ]
    save(["pushQuietHours": current])
  }

  private func quietHours(_ stored: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSection {
        NessieSwitchRow(
          adminText("settings.notifications.quietHours"),
          isOn: Binding(get: { stored != .null }, set: { setQuiet($0) }), isBusy: runner.isBusy)
      }
      if stored != .null {
        NessieDateField(
          adminText("settings.notifications.start"),
          selection: Binding(get: { clock(stored["start"].text) }, set: { quiet(stored, start: clockText($0)) }),
          mode: .time)
          .nessiePageMargin()
        NessieDateField(
          adminText("settings.notifications.end"),
          selection: Binding(get: { clock(stored["end"].text) }, set: { quiet(stored, end: clockText($0)) }),
          mode: .time)
          .nessiePageMargin()
        AdminZoneRow(label: adminText("settings.notifications.timezone"), zone: stored["timezone"].text) {
          quiet(stored, zone: $0)
        }
      }
    }
  }

  private func setQuiet(_ on: Bool) {
    if !on {
      save(["pushQuietHours": NSNull()])
      return
    }
    let body: [String: Any] = ["start": "22:00", "end": "07:00", "timezone": TimeZone.current.identifier]
    save(["pushQuietHours": body])
  }

  private func supervision(_ stored: ChatValue) -> some View {
    let family = session.viewer.teamInterface == "family"
    let kinds = ["safety", "distress", "guidance", "rule_workaround"]
    var chosen: Set<String> = stored == .null
      ? ["safety", "distress", "guidance"] : Set(stored.items.map(\.text))
    chosen.insert("safety")
    let title = family
      ? adminText("family-shell.supervision.alertKinds.title") : adminText("settings.notifications.supervision.title")
    let footer = family
      ? adminText("family-shell.supervision.alertKinds.description")
      : adminText("settings.notifications.supervision.description")
    return NessieSection(title, footer: footer) {
      ForEach(kinds, id: \.self) { kind in
        NessieSwitchRow(
          supervisionWord(family, kind, "label"),
          detail: supervisionWord(family, kind, "description"),
          isOn: Binding(get: { chosen.contains(kind) }, set: { on in
            var next = chosen
            if on { next.insert(kind) } else { next.remove(kind) }
            save(["supervisorAlertKinds": kinds.filter { next.contains($0) }])
          }), isBusy: runner.isBusy || kind == "safety")
      }
    }
  }

  private func supervisionWord(_ family: Bool, _ kind: String, _ part: String) -> String {
    family
      ? adminText("family-shell.supervision.alertKinds.kinds." + kind + "." + part)
      : adminText("settings.notifications.supervision.kinds." + kind + "." + part)
  }
}
