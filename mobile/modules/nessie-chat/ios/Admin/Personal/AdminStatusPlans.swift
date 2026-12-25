import NessieUI
import SwiftUI

/// Weekdays in the order a week is read: Monday first. `0` is Sunday, as the server counts.
let adminStatusWeekdays = [1, 2, 3, 4, 5, 6, 0]

/// The schedules that differ only in their weekday, drawn as one plan.
struct AdminStatusGroup: Identifiable {
  let id: String
  let plans: [ChatValue]
  var first: ChatValue { plans.first ?? .null }
}

func adminStatusGroups(_ schedules: [ChatValue]) -> [AdminStatusGroup] {
  var order: [String] = []
  var grouped: [String: [ChatValue]] = [:]
  for plan in schedules {
    let fields = ["kind", "label", "startTime", "endTime", "timezone", "startsAt", "endsAt"]
    let key = fields.map { plan[$0].text }.joined(separator: "|")
    if grouped[key] == nil { order.append(key) }
    grouped[key, default: []].append(plan)
  }
  return order.map { AdminStatusGroup(id: $0, plans: grouped[$0] ?? []) }
}

func adminWeekdayName(_ day: Int) -> String {
  let formatter = DateFormatter()
  formatter.locale = chatLocale()
  let names = formatter.standaloneWeekdaySymbols ?? []
  return names.indices.contains(day) ? names[day] : String(day)
}

private func adminShortDays(_ group: AdminStatusGroup) -> String {
  let days = adminStatusWeekdays.filter { day in group.plans.contains { $0["dayOfWeek"].count == day } }
  let names = days.map { String(adminWeekdayName($0).prefix(2)) }
  let places = days.compactMap { adminStatusWeekdays.firstIndex(of: $0) }
  let consecutive = places.count > 2 && places.last == (places.first ?? 0) + places.count - 1
  if consecutive, let first = names.first, let last = names.last { return first + "–" + last }
  return names.joined(separator: ", ")
}

private func adminPlanDay(_ raw: String) -> String {
  guard let date = adminPersonalDate(raw) else { return raw }
  return date.formatted(.dateTime.day().month().hour().minute().locale(chatLocale()))
}

func adminStatusRange(_ plan: ChatValue) -> String {
  adminPlanDay(plan["startsAt"].text) + " " + adminText("settings.statuses.dateRangeBetween") + " "
    + adminPlanDay(plan["endsAt"].text)
}

/// The one line a status list says about when a status turns itself on.
func adminStatusBriefPlans(_ schedules: [ChatValue]) -> String {
  let groups = adminStatusGroups(schedules)
  guard let group = groups.first else { return adminText("settings.statuses.manualOnly") }
  let plan = group.first
  var line = plan["kind"].text == "weekly"
    ? adminShortDays(group) + " · " + plan["startTime"].text + "–" + plan["endTime"].text
    : adminStatusRange(plan)
  if groups.count > 1 { line += " +" + String(groups.count - 1) }
  return line
}

/// Add a weekly plan or a date range to a status.
struct AdminStatusPlanForm: View {
  let session: AdminSession
  let statusID: String
  let onDone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var weekly = true
  @State var label = ""
  @State var days: Set<Int> = [1, 2, 3, 4, 5]
  @State var zone = TimeZone.current.identifier
  @State var from = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date()) ?? Date()
  @State var until = Calendar.current.date(bySettingHour: 13, minute: 0, second: 0, of: Date()) ?? Date()
  @State var starts = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 / 3600).rounded(.up) * 3600)
  @State var ends = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 / 3600).rounded(.up) * 3600 + 3600)
  @State var done: Set<Int> = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSegmentedControl(
        adminText("settings.statuses.type"), selection: $weekly,
        options: [
          NessieOption(true, adminText("settings.statuses.weekly")),
          NessieOption(false, adminText("settings.statuses.dateRangeType")),
        ])
        .nessiePageMargin()
      NessieFormField(adminText("settings.statuses.optionalLabel")) {
        NessieTextField(adminText("settings.statuses.scheduleLabelPlaceholder"), text: $label)
      }
      .nessiePageMargin()
      if weekly { weeklyFields } else { rangeFields }
      AdminPersonalProblem(message: runner.error)
      NessieButtonRow {
        NessieButton(
          adminText("settings.statuses.addSchedule"), variant: .primary, isLoading: runner.isBusy
        ) { submit() }
      }
      .nessiePageMargin()
    }
  }

  private var weeklyFields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSection {
        ForEach(adminStatusWeekdays, id: \.self) { day in
          NessieChoiceRow(adminWeekdayName(day), kind: .multiple, isSelected: days.contains(day)) {
            if days.contains(day) { days.remove(day) } else { days.insert(day) }
          }
        }
      }
      NessieDateField(adminText("settings.statuses.startTime"), selection: $from, mode: .time)
        .nessiePageMargin()
      NessieDateField(adminText("settings.statuses.endTime"), selection: $until, mode: .time)
        .nessiePageMargin()
      AdminZoneRow(label: adminText("settings.statuses.timezone"), zone: zone) { zone = $0 }
    }
  }

  private var rangeFields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieDateField(adminText("settings.statuses.starts"), selection: $starts, mode: .dateTime)
        .nessiePageMargin()
      NessieDateField(adminText("settings.statuses.ends"), selection: $ends, mode: .dateTime)
        .nessiePageMargin()
    }
  }

  private func clock(_ date: Date) -> String {
    let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }

  private func submit() {
    let chosen = adminStatusWeekdays.filter { days.contains($0) && !done.contains($0) }
    if weekly && chosen.isEmpty {
      runner.error = adminText("settings.statuses.chooseDays")
      return
    }
    let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let shared = adminPersonalValue(name.isEmpty ? nil : name)
    let path = "/api/v1/identity/statuses/" + adminSegment(statusID) + "/schedules"
    runner.run(reload: false) {
      if !weekly {
        try await session.post(path, [
          "kind": "date_range", "label": shared, "startsAt": adminPersonalWireTime(starts),
          "endsAt": adminPersonalWireTime(ends),
        ])
      } else {
        try await addDays(chosen, path: path, label: shared)
      }
      onDone()
    }
  }

  private func addDays(_ chosen: [Int], path: String, label: Any) async throws {
    var created = 0
    do {
      for day in chosen {
        try await session.post(path, [
          "kind": "weekly", "label": label, "dayOfWeek": day, "timezone": zone, "startTime": clock(from),
          "endTime": clock(until),
        ])
        done.insert(day)
        created += 1
      }
    } catch {
      if created == 0 { throw error }
      throw ChatFailure(message: adminText("settings.statuses.partialScheduleFailure", [
        "created": String(created), "total": String(chosen.count), "error": adminPersonalFailure(error),
      ]))
    }
  }
}
