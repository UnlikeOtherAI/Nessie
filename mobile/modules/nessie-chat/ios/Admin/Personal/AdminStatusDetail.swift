import NessieUI
import SwiftUI

private let adminStatusDetailPath = "/api/v1/identity/statuses"
private let adminStatusDurations = [0, 15, 30, 60, 120, 240, 480, 1440]

private func adminDurationName(_ minutes: Int) -> String {
  minutes == 0
    ? adminText("settings.statuses.clearNever") : adminText("settings.statuses.duration\(minutes)")
}

/// `/settings/status/:id`: one status, when it is on, and its schedules.
struct AdminStatusDetail: View {
  let session: AdminSession
  let statusID: String
  @StateObject var runner = AdminPersonalRunner()
  @State var editing = false
  @State var deleting = false
  @State var planning = false

  var body: some View {
    AdminScreen(
      title: adminText("settings.statuses.status"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      AdminPersonalLoad(
        key: "status-\(statusID)", failure: adminText("settings.statuses.loadFailed"),
        load: { try await session.get(adminStatusDetailPath) }
      ) { data in
        if let status = data.items.first(where: { $0.id == statusID }) {
          content(status)
        } else {
          NessieEmptyState(adminText("settings.statuses.notFound"))
        }
      }
      .id("status-\(statusID)-\(runner.version)")
      AdminPersonalProblem(message: runner.error)
    }
    .nessieSheet(adminText("settings.statuses.addSchedule"), isPresented: $planning, size: .large) {
      AdminStatusPlanForm(session: session, statusID: statusID) {
        planning = false
        runner.refresh()
      }
    }
  }

  private var path: String { adminStatusDetailPath + "/" + adminSegment(statusID) }

  @ViewBuilder private func content(_ status: ChatValue) -> some View {
    let title = [status["emoji"].text, status["label"].text].filter { !$0.isEmpty }.joined(separator: " ")
    let manual = status["isActive"].yes
    NessieSection {
      NessieListRow(
        title,
        subtitle: status["activeNow"].yes
          ? adminText("settings.statuses.currentlyVisible") : adminText("settings.statuses.notCurrentlyVisible"),
        accessory: .chevron
      ) { editing = true }
    }
    NessieButtonRow {
      NessieButton(
        manual ? adminText("settings.statuses.clearActive") : adminText("settings.statuses.activate"),
        isLoading: runner.busy == "active"
      ) { toggle(manual) }
    }
    .nessiePageMargin()
    duration(status["clearAfterMinutes"].count)
    schedules(status["schedules"].items)
    NessieButtonRow {
      NessieButton(adminText("settings.statuses.deleteStatus"), destructive: true) { deleting = true }
    }
    .nessiePageMargin()
    .nessieSheet(adminText("settings.statuses.status"), isPresented: $editing) {
      AdminStatusEdit(session: session, status: status) {
        editing = false
        runner.refresh()
      }
    }
    .nessieConfirm(
      adminText("settings.statuses.deleteConfirmationTitle", ["label": status["label"].text]),
      isPresented: $deleting,
      message: status["rules"].items.isEmpty
        ? adminText("settings.statuses.deleteSchedulesConfirmation")
        : adminText("settings.statuses.deleteConfirmation"),
      confirmTitle: adminText("settings.statuses.deleteStatus"), cancelTitle: adminText("common.cancel")
    ) { remove() }
  }

  private func duration(_ minutes: Int) -> some View {
    NessieFormField(adminText("settings.statuses.clearAutomatically")) {
      NessieSelect(
        adminText("settings.statuses.clearAutomatically"),
        selection: Binding<Int>(get: { minutes }, set: { setDuration($0) }),
        options: adminStatusDurations.map { NessieOption($0, adminDurationName($0)) })
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func schedules(_ plans: [ChatValue]) -> some View {
    let groups = adminStatusGroups(plans)
    NessieSectionHeader(adminText("settings.statuses.schedules"))
    AdminPersonalHint(
      text: groups.isEmpty
        ? adminText("settings.statuses.noSchedules") : adminText("settings.statuses.planDescription"))
    if !groups.isEmpty {
      NessieSection {
        ForEach(groups) { planRow($0) }
      }
    }
    NessieButtonRow {
      NessieButton(adminText("settings.statuses.addSchedule"), icon: .plus) { planning = true }
    }
    .nessiePageMargin()
  }

  private func planRow(_ group: AdminStatusGroup) -> some View {
    let plan = group.first
    let weekly = plan["kind"].text == "weekly"
    let days = adminStatusWeekdays
      .filter { day in group.plans.contains { $0["dayOfWeek"].count == day } }
      .map { adminWeekdayName($0) }
    let detail = weekly
      ? days.joined(separator: ", ") + " · " + plan["startTime"].text + "–" + plan["endTime"].text + " · "
        + plan["timezone"].text
      : adminStatusRange(plan)
    let kind = weekly
      ? adminText("settings.statuses.weekly") : adminText("settings.statuses.dateRangeType")
    return HStack {
      NessieListRow(plan["label"].text.isEmpty ? kind : plan["label"].text, subtitle: detail, subtitleLines: 6)
      NessieMoreButton(items: [
        NessieMenuItem(id: "remove", adminText("settings.statuses.removePlan"), destructive: true) {
          removePlans(group.plans.map(\.id))
        },
      ])
    }
  }

  private func toggle(_ active: Bool) {
    runner.run("active", failure: adminText("settings.statuses.saveFailed")) {
      if active {
        try await session.delete(adminStatusDetailPath + "/active")
      } else {
        try await session.post(path + "/activate")
      }
      session.refreshSession()
    }
  }

  private func setDuration(_ minutes: Int) {
    runner.run("duration", failure: adminText("settings.statuses.saveFailed")) {
      let value: Any = minutes == 0 ? NSNull() : minutes
      try await session.patch(path, ["clearAfterMinutes": value])
    }
  }

  private func removePlans(_ ids: [String]) {
    runner.run("plan", failure: adminText("settings.statuses.removeScheduleFailed"), reload: false) {
      // Even a failed group can have removed some days. Read the remaining IDs before retry.
      defer { runner.refresh() }
      for id in ids {
        try await session.delete(path + "/schedules/" + adminSegment(id))
      }
    }
  }

  private func remove() {
    runner.run("delete", failure: adminText("settings.statuses.saveFailed"), reload: false) {
      try await session.delete(path)
      session.refreshSession()
      session.back()
    }
  }
}

/// Rename a status or change its icon.
struct AdminStatusEdit: View {
  let session: AdminSession
  let status: ChatValue
  let onDone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var emoji: String?
  @State var label: String?
  @State var missing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(adminText("settings.statuses.statusIcon")) {
        NessieTextField(
          adminText("settings.statuses.statusIcon"),
          text: Binding(get: { emoji ?? status["emoji"].text }, set: { emoji = $0 }))
      }
      .nessiePageMargin()
      NessieFormField(
        adminText("settings.statuses.label"), isRequired: true,
        error: missing ? adminText("settings.statuses.labelRequired") : nil
      ) {
        NessieTextField(
          adminText("settings.statuses.label"),
          text: Binding(get: { label ?? status["label"].text }, set: { label = $0 }), hasError: missing)
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
      NessieButtonRow {
        NessieButton(adminText("common.save"), variant: .primary, isLoading: runner.isBusy) { save() }
      }
      .nessiePageMargin()
    }
  }

  private func save() {
    let name = (label ?? status["label"].text).trimmingCharacters(in: .whitespacesAndNewlines)
    missing = name.isEmpty
    guard !missing else { return }
    let icon = (emoji ?? status["emoji"].text).trimmingCharacters(in: .whitespacesAndNewlines)
    runner.run(failure: adminText("settings.statuses.saveFailed"), reload: false) {
      try await session.patch(
        adminStatusDetailPath + "/" + adminSegment(status.id),
        ["label": name, "emoji": adminPersonalValue(icon.isEmpty ? nil : icon)])
      session.refreshSession()
      onDone()
    }
  }
}
