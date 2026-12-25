import NessieUI
import SwiftUI

private let adminStatusesPath = "/api/v1/identity/statuses"

private struct AdminStatusPreset: Identifiable {
  let id: String
  let label: String
}

private func adminStatusPresets() -> [AdminStatusPreset] {
  [
    AdminStatusPreset(id: "📅", label: adminText("settings.statuses.presetMeeting")),
    AdminStatusPreset(id: "🤒", label: adminText("settings.statuses.presetSick")),
    AdminStatusPreset(id: "🌴", label: adminText("settings.statuses.presetVacation")),
  ]
}

/// `/settings/status`: the statuses a person keeps, and which one is on now.
struct AdminStatusesScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var page = 1
  @State var adding = false

  var body: some View {
    AdminScreen(
      title: adminText("settings.statuses.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      AdminPersonalHint(text: adminText("settings.statuses.description"))
      NessieButtonRow {
        NessieButton(adminText("settings.statuses.newStatus"), icon: .plus, variant: .primary) { adding = true }
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
      AdminPersonalLoad(
        key: "statuses-\(runner.version)", failure: adminText("settings.statuses.loadFailed"),
        load: { try await session.get(adminStatusesPath) }
      ) { data in
        list(data.items)
      }
    }
    .nessieSheet(adminText("settings.statuses.newStatus"), isPresented: $adding) {
      AdminStatusNew(session: session) { id in
        adding = false
        runner.refresh()
        session.open(adminPersonalPath(session, "status/" + adminSegment(id)))
      }
    }
  }

  @ViewBuilder private func list(_ statuses: [ChatValue]) -> some View {
    if statuses.isEmpty {
      NessieEmptyState(adminText("settings.statuses.empty"))
    } else {
      NessieSection {
        ForEach(adminPersonalSlice(statuses, page), id: \.id) { row($0) }
      }
      AdminPager(page: page, pageCount: adminPersonalPages(statuses.count), onPage: { page = $0 })
    }
    NessieSection(adminText("settings.statuses.quickAdd")) {
      ForEach(adminStatusPresets()) { preset in
        NessieListRow(preset.id + " " + preset.label) { quickAdd(preset, statuses: statuses) }
      }
    }
  }

  private func row(_ status: ChatValue) -> some View {
    let title = [status["emoji"].text, status["label"].text].filter { !$0.isEmpty }.joined(separator: " ")
    let active = status["isActive"].yes
    return HStack {
      NessieListRow(
        title,
        subtitle: active
          ? adminText("settings.statuses.activeManual") : adminStatusBriefPlans(status["schedules"].items),
        meta: status["activeNow"].yes ? adminText("settings.statuses.active") : nil, accessory: .chevron
      ) { session.open(adminPersonalPath(session, "status/" + adminSegment(status.id))) }
      NessieMoreButton(items: [
        NessieMenuItem(
          id: "active",
          active ? adminText("settings.statuses.clearActive") : adminText("settings.statuses.activate")
        ) { change(active ? nil : status.id) },
      ])
    }
  }

  private func change(_ id: String?) {
    let failure = id == nil ? adminText("settings.statuses.clearFailed") : adminText("settings.statuses.saveFailed")
    runner.run(failure: failure) {
      if let id {
        try await session.post(adminStatusesPath + "/" + adminSegment(id) + "/activate")
      } else {
        try await session.delete(adminStatusesPath + "/active")
      }
      session.refreshSession()
    }
  }

  private func quickAdd(_ preset: AdminStatusPreset, statuses: [ChatValue]) {
    let existing = statuses.first { $0["emoji"].text == preset.id && $0["label"].text == preset.label }
    runner.run(failure: adminText("settings.statuses.createFailed")) {
      var id = existing?.id ?? ""
      if id.isEmpty {
        let created = try await session.post(adminStatusesPath, ["label": preset.label, "emoji": preset.id])
        id = created.id
      }
      try await session.post(adminStatusesPath + "/" + adminSegment(id) + "/activate")
      session.refreshSession()
    }
  }
}

/// The new-status sheet: an icon and a name.
struct AdminStatusNew: View {
  let session: AdminSession
  let onCreated: (String) -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var emoji = ""
  @State var label = ""
  @State var missing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(adminText("settings.statuses.icon")) {
        NessieTextField(adminText("settings.statuses.icon"), text: $emoji)
      }
      .nessiePageMargin()
      NessieFormField(
        adminText("settings.statuses.label"), isRequired: true,
        error: missing ? adminText("settings.statuses.labelRequired") : nil
      ) {
        NessieTextField(adminText("settings.statuses.labelPlaceholder"), text: $label, hasError: missing)
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
      NessieButtonRow {
        NessieButton(
          runner.isBusy ? adminText("settings.statuses.adding") : adminText("settings.statuses.addStatus"),
          variant: .primary, isLoading: runner.isBusy
        ) { create() }
      }
      .nessiePageMargin()
    }
  }

  private func create() {
    let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
    missing = name.isEmpty
    guard !missing else { return }
    let icon = emoji.trimmingCharacters(in: .whitespacesAndNewlines)
    runner.run(failure: adminText("settings.statuses.createFailed"), reload: false) {
      let created = try await session.post(
        adminStatusesPath, ["label": name, "emoji": adminPersonalValue(icon.isEmpty ? nil : icon)])
      onCreated(created.id)
    }
  }
}
