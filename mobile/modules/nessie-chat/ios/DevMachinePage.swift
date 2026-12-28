import SwiftUI

/// One machine: whether all its work is paused, and what it may be used for and when.
/// Its live load and its own sessions are the page's tabs; they open there.
struct DevMachinePage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let machineID: String
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var title = ""
  /// Whether the bar offers "Pause all work": the reader may manage the machine and it is not paused.
  @State private var canPause = false
  @State private var pausePending = false
  @State private var pauseFailed = false
  @State private var leases: [ChatValue] = []

  private var pausePath: String { "/api/v1/executors/" + ClientsLink.segment(machineID) + "/dev-pause" }

  var body: some View {
    ThemedList {
      DevRead(
        api: api, path: "/api/v1/executors/dev/machines", loadingKey: "machines.loading", errorKey: "machines.loadError",
        revision: revision
      ) { data in
        if let machine = data["machines"].items.first(where: { $0.id == machineID }) {
          Section {
            Picker(devText("executors.catalog.computerView"), selection: Binding(
              get: { "availability" },
              set: { if $0 != "availability" { navigate(DevRoute.machine(machineID, view: $0)) } }
            )) {
              Text(devText("executors.catalog.monitor")).tag("monitor")
              Text(devText("native.machine.sessions")).tag("sessions")
              Text(devText("availability.tab")).tag("availability")
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
          }
          .onAppear { adopt(machine) }
          .onChange(of: machine) { _, next in adopt(next) }
          paused(machine)
          if pauseFailed { Section { DevNote(text: devText("pauseAll.failed"), tone: .danger) } }
          DevMachineLeases(api: api, leases: $leases)
          DevMachineAvailability(api: api, machine: machine) { revision += 1 }
            .id(machine.id + ":" + String(machine["viewer"]["canManage"].yes))
        } else {
          Section { Text(devText("monitor.notFound")) }
        }
      }
    }
    .refreshable { revision += 1 }
    .task(id: revision) {
      let next = await DevMachineLeases.read(api, machineID: machineID)
      if !Task.isCancelled, api.isActive { leases = next }
    }
    .navigationTitle(title.isEmpty ? devText("machines.columns.machine") : title)
    .toolbar {
      if canPause {
        Menu {
          Section(devText("pauseAll.note")) {
            Button(devText("pauseAll.hour")) { pause(until: Date().addingTimeInterval(3600)) }
            Button(devText("pauseAll.tomorrow")) { pause(until: Self.tomorrowMorning()) }
            Button(devText("pauseAll.manual")) { pause(until: nil) }
          }
        } label: {
          Image(systemName: "pause.circle")
        }
        .accessibilityLabel(devText("pauseAll.action"))
        .disabled(pausePending)
      }
    }
  }

  /// That a pause is on, who started it and until when, with Resume for somebody who may manage the machine.
  @ViewBuilder private func paused(_ machine: ChatValue) -> some View {
    let pause = machine["pause"]
    if pause != .null {
      let name = pause["by"]["name"].text
      let until = pause["until"].text
      Section {
        VStack(alignment: .leading, spacing: 10) {
          Label {
            Text(devText(
              "pauseAll." + (name.isEmpty ? "on" : "by") + (until.isEmpty ? "Open" : "Until"),
              ["name": name, "time": DevTime.dateTime(until)]) + " " + devText("pauseAll.kept"))
              .fixedSize(horizontal: false, vertical: true)
          } icon: {
            Image(systemName: "pause.circle.fill").foregroundStyle(palette.warning)
          }
          if machine["viewer"]["canManage"].yes {
            Button(devText("pauseAll.resume")) { resume() }.buttonStyle(.bordered).disabled(pausePending)
          }
        }
        .padding(.vertical, 4)
        .accessibilityIdentifier("nessie.native.dev.paused")
      }
      .listRowBackground(palette.warning.opacity(0.12))
    }
  }

  private func adopt(_ machine: ChatValue) {
    title = machine["label"].text
    canPause = machine["viewer"]["canManage"].yes && machine["pause"] == .null
  }

  /// Tomorrow at 08:00 on this device's clock.
  private static func tomorrowMorning() -> Date {
    let calendar = Calendar.current
    let tomorrow = calendar.date(byAdding: .day, value: 1, to: Date()) ?? Date().addingTimeInterval(86_400)
    return calendar.date(bySettingHour: 8, minute: 0, second: 0, of: tomorrow) ?? tomorrow
  }

  private func pause(until: Date?) {
    change("POST", ["until": until.map { DevTime.stamp($0) as Any } ?? NSNull()])
  }

  private func resume() { change("DELETE", nil) }

  private func change(_ method: String, _ body: [String: Any]?) {
    guard !pausePending else { return }
    pausePending = true
    pauseFailed = false
    Task { @MainActor in
      defer { pausePending = false }
      do {
        try await api.get(pausePath, method, body)
        if api.isActive { revision += 1 }
      } catch {
        if api.isActive { pauseFailed = true }
      }
    }
  }
}

/// What a machine may be used for and when: whether it is a personal computer or a
/// team machine, coding sessions and builds each with their hours, and how many
/// sessions may run at once. A change is saved when it is made; a half-set time
/// waits until the day ends after it starts again.
struct DevMachineAvailability: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let machine: ChatValue
  let reload: () -> Void
  /// What the person has set and the server has not confirmed yet.
  @State private var draft = DevSettingsDraft()
  /// The server's answer to the last save, shown until the next read carries it.
  @State private var confirmed: DevSettings?
  @State private var saving: Task<Void, Never>?
  @State private var failed = false

  private var saved: DevSettings { confirmed ?? DevSettings(machine["settings"]) }
  private var disabled: Bool { !machine["viewer"]["canManage"].yes }
  private var path: String { "/api/v1/executors/" + ClientsLink.segment(machine.id) + "/dev-settings" }

  var body: some View {
    let settings = draft.applying(to: saved)
    if disabled { Section { DevNote(text: devText("availability.readOnly")) } }
    Section {
      ForEach(["personal", "team"], id: \.self) { kind in
        Button { apply(\.kind, kind, ["kind": kind]) } label: {
          HStack(alignment: .top, spacing: 12) {
            Image(systemName: settings.kind == kind ? "largecircle.fill.circle" : "circle")
              .foregroundStyle(settings.kind == kind ? palette.link : palette.textMuted).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
              Text(devText("availability.kind." + kind + ".label")).font(.body.weight(.semibold))
                .foregroundStyle(palette.text)
              Text(devText("availability.kind." + kind + ".hint")).font(.footnote).foregroundStyle(palette.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            }
          }
        }
        .disabled(disabled)
        .accessibilityAddTraits(settings.kind == kind ? .isSelected : [])
      }
    } header: {
      Text(devText("availability.kind.title"))
    } footer: {
      Text(devText("availability.kind.description"))
    }
    DevUseFields(use: "sessions", value: settings.sessions, saved: saved.sessions, disabled: disabled) { next in
      apply(\.sessions, next, next.valid ? ["sessions": next.json] : nil)
    }
    Section {
      Stepper(value: Binding(
        get: { settings.maxSessions },
        set: { next in apply(\.maxSessions, next, ["maxSessions": next]) }
      ), in: 1...DevSettings.maxSessionsLimit) {
        LabeledContent(devText("availability.limit.label"), value: String(settings.maxSessions))
      }
      .disabled(disabled)
      if settings.kind == "personal" {
        Toggle(isOn: Binding(
          get: { settings.lendToTeam },
          set: { next in apply(\.lendToTeam, next, ["lendToTeam": next]) }
        )) {
          VStack(alignment: .leading, spacing: 2) {
            Text(devText("availability.lend.label"))
            Text(devText("availability.lend.hint")).font(.footnote).foregroundStyle(palette.textMuted)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
        .disabled(disabled)
        .accessibilityIdentifier("nessie.native.dev.lend")
      }
    } header: {
      Text(devText("availability.limit.title"))
    } footer: {
      Text(devText("availability.limit.description"))
    }
    DevUseFields(use: "builds", value: settings.builds, saved: saved.builds, disabled: disabled) { next in
      apply(\.builds, next, next.valid ? ["builds": next.json] : nil)
    }
    if !settings.valid { Section { DevNote(text: devText("availability.invalid")) } }
    if failed { Section { DevNote(text: devText("availability.saveError"), tone: .danger) } }
    // Once a read carries what was saved, the read is the truth again.
    EmptyView().onChange(of: machine["settings"]) { _, _ in confirmed = nil }
  }

  /// Show the change at once, and send it when it is something the server takes.
  /// Saves go one after another, so two quick changes land in the order they were made.
  private func apply<Value>(
    _ field: WritableKeyPath<DevSettingsDraft, DevSettingsDraft.Edit<Value>?>,
    _ value: Value, _ body: [String: Any]?
  ) {
    let edit = DevSettingsDraft.Edit(value: value)
    draft[keyPath: field] = edit
    guard let body else { return }
    failed = false
    let previous = saving
    saving = Task { @MainActor in
      await previous?.value
      do {
        let saved = try await api.get(path, "PUT", body)
        guard api.isActive else { return }
        confirmed = DevSettings(saved)
        draft.settle(field, edit)
        reload()
      } catch {
        if api.isActive {
          draft.settle(field, edit)
          failed = true
        }
      }
    }
  }
}

/// One use of the machine: on or off, and when.
private struct DevUseFields: View {
  let use: String
  let value: DevUseSetting
  let saved: DevUseSetting
  let disabled: Bool
  let change: (DevUseSetting) -> Void

  var body: some View {
    Section {
      Toggle(devText("availability." + use + ".switch"), isOn: Binding(
        get: { value.enabled },
        set: { enabled in change(value.switching(to: enabled, saved: saved)) }
      ))
      .disabled(disabled)
      if value.enabled {
        Picker(devText("availability.when"), selection: Binding(
          get: { value.mode },
          set: { mode in
            var next = value
            next.mode = mode
            next.week = mode == "any" ? nil : value.week ?? DevWeekHours()
            change(next)
          }
        )) {
          ForEach(["any", "within", "outside"], id: \.self) { Text(devText("availability.hours." + $0)).tag($0) }
        }
        .disabled(disabled)
        if let week = value.week, value.mode != "any" {
          DevWeekHoursFields(
            week: week, offLabel: devText("availability.dayOff." + value.mode), disabled: disabled
          ) { hours in
            var next = value
            next.week = hours
            change(next)
          }
        }
      }
    } header: {
      Text(devText("availability." + use + ".title"))
    } footer: {
      Text(devText("availability." + use + ".description"))
    }
  }
}
