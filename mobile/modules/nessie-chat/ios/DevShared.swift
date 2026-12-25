import SwiftUI

/// A string from the Dev catalogue (`Dev.xcstrings`), which keeps the admin's own keys
/// and wording, with `{{name}}` placeholders filled in.
func devText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Dev")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// `key_one`, `key_few` or `key_other` for a count, in the language the app speaks.
func devCount(_ key: String, _ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  return devText(key + "_" + form, ["count": String(count)])
}

/// A code the server sent, in words. A code from a newer server has no words yet,
/// so it is shown as it came rather than as a catalogue key.
func devWord(_ group: String, _ code: String) -> String {
  let key = group + "." + code
  let text = devText(key)
  return text == key ? code.replacingOccurrences(of: "_", with: " ") : text
}

enum DevTime {
  private static let lock = NSLock()
  private static var relativeFormatters: [String: RelativeDateTimeFormatter] = [:]
  private static let isoFormatter: ISO8601DateFormatter = {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format
  }()

  static func date(_ raw: String) -> Date? { workDate(raw) }

  /// "5 minutes ago", as the lists say when something last changed.
  static func relative(_ raw: String) -> String {
    guard let date = date(raw) else { return "" }
    let locale = chatLocale()
    return lock.withLock {
      let format: RelativeDateTimeFormatter
      if let cached = relativeFormatters[locale.identifier] {
        format = cached
      } else {
        let created = RelativeDateTimeFormatter()
        created.locale = locale
        created.unitsStyle = .short
        relativeFormatters[locale.identifier] = created
        format = created
      }
      let now = Date()
      return format.localizedString(for: min(date, now), relativeTo: now)
    }
  }

  /// The time of day alone, as a conversation's own lines say it.
  static func clock(_ raw: String) -> String {
    guard let date = date(raw) else { return "" }
    return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
  }

  static func dateTime(_ raw: String) -> String {
    guard let date = date(raw) else { return "" }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
  }

  /// When a machine's answer next changes, short enough for a row: "Mon 20:00".
  static func change(_ raw: String) -> String {
    guard let date = date(raw) else { return "" }
    return date.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.abbreviated).hour().minute())
  }

  static func stamp(_ date: Date) -> String {
    lock.withLock { isoFormatter.string(from: date) }
  }
}

enum DevTone { case muted, info, warning, accent, danger, success, outline }

/// A state in a word, coloured the way the web's pills are.
struct DevPill: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  let tone: DevTone

  private var fill: Color {
    switch tone {
    case .muted, .outline: return palette.controlSurface
    case .info: return palette.link.opacity(0.16)
    case .warning: return palette.warning.opacity(0.22)
    case .accent: return palette.contentAccent.opacity(0.18)
    case .danger: return palette.danger.opacity(0.18)
    case .success: return palette.color("success", default: Color(uiColor: .systemGreen)).opacity(0.2)
    }
  }

  var body: some View {
    Text(text)
      .font(.caption.weight(.medium))
      .foregroundStyle(tone == .muted || tone == .outline ? palette.textMuted : palette.text)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(fill, in: Capsule())
      .overlay { if tone == .outline { Capsule().strokeBorder(palette.divider) } }
      .fixedSize()
  }
}

/// What Dev's states are called and coloured, in one place, so the Work list, a
/// ticket's screen and the Machines screens cannot say them two ways.
enum DevWords {
  static func stageTone(_ stage: String) -> DevTone {
    switch stage {
    case "working": return .info
    case "needs_you": return .warning
    case "review", "merge_checks": return .accent
    case "blocked": return .danger
    case "done": return .success
    default: return .muted
    }
  }

  static func stagePill(_ stage: String) -> DevPill {
    DevPill(text: devWord("workStage", stage), tone: stageTone(stage))
  }

  /// Why a ticket is in its stage; nil when the server gave no reason or one with no words.
  static func stageReason(_ item: ChatValue) -> String? {
    let code = item["stageReason"].text
    guard !code.isEmpty else { return nil }
    let key = "stageReason." + code
    let text = devText(key)
    return text == key ? nil : text
  }

  static func sessionTone(_ state: String) -> DevTone {
    switch state {
    case "starting", "working": return .info
    case "waiting": return .warning
    case "failed": return .danger
    case "unknown": return .outline
    default: return .muted
    }
  }

  /// A session's state, or what it waits on a person for when it waits.
  static func sessionPill(_ session: ChatValue) -> DevPill {
    let waiting = session["waiting"]["kind"].text
    let state = session["state"].text
    return DevPill(
      text: waiting.isEmpty ? devWord("sessionState", state) : devWord("sessionWaiting", waiting),
      tone: sessionTone(state))
  }

  static func pull(_ pull: ChatValue) -> String {
    let state = pull["state"].text
    if state != "open" { return devWord("pull", state) }
    let checks = pull["checks"].text
    return checks.isEmpty ? devText("pull.open") : devWord("pull.checks", checks)
  }

  /// A ticket's own key, or nil where the team's tickets have no keys and the server sent its id.
  static func ticketKey(_ ticket: ChatValue) -> String? {
    let key = ticket["key"].text
    return key.isEmpty || key == ticket["taskId"].text ? nil : key
  }

  /// The machines a ticket's sessions run on, each named once, in the order they appear.
  static func machines(_ sessions: [ChatValue]) -> [String] {
    var seen = Set<String>()
    return sessions.compactMap { $0["machine"]["label"].text }.filter { !$0.isEmpty && seen.insert($0).inserted }
  }

  /// Why a machine cannot take a use now and until when; `open` when it can.
  static func availability(_ now: ChatValue, open: String) -> String {
    if now["available"].yes || now["eligible"].yes { return open }
    let reason = now["reason"].text
    let until = now["changesAt"].text
    return [
      reason.isEmpty ? devText("placement.notFree") : devWord("admission", reason),
      until.isEmpty ? nil : devText("placement.until", ["time": DevTime.change(until)])
    ].compactMap { $0 }.joined(separator: " · ")
  }

  static func inUse(_ sessions: ChatValue) -> String {
    devText("machines.inUse", ["running": String(sessions["running"].count), "limit": String(sessions["limit"].count)])
  }

  static func load(_ machine: ChatValue) -> String {
    let load = machine["load"]
    var parts: [String] = []
    if case .number(let cpu) = load["cpu"] {
      parts.append(devText("machines.cpu", ["percent": String(Int(cpu.rounded()))]))
    }
    if case .number(let used) = load["memoryUsedBytes"], case .number(let total) = load["memoryTotalBytes"], total > 0 {
      parts.append(devText("machines.memory", ["percent": String(Int((100 * used / total).rounded()))]))
    }
    return parts.isEmpty ? devText("machines.noReading") : parts.joined(separator: " · ")
  }
}

private struct DevReadTask: Equatable {
  let key: ClientsReadKey
  let visible: Bool
  let attempt: Int
  let revision: Int
}

/// One read a screen follows: it shows what it has while the next answer is on its
/// way, and reads again on its own while the screen is in front. A failed re-read
/// leaves what is already shown; only a first read that fails says so.
struct DevRead<Content: View>: View {
  let api: ChatAPI
  let path: String
  let loadingKey: String
  let errorKey: String
  /// Bumped by the screen after a write or a pull, to read again at once.
  var revision = 0
  /// How long to wait before reading again, given the last answer; nil to stop.
  var every: (ChatValue) -> Duration? = { _ in .seconds(10) }
  var cacheOnly = false
  var request: (() async throws -> ChatValue)?
  @ViewBuilder let content: (ChatValue) -> Content
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var result: (key: ClientsReadKey, value: Result<ChatValue, Error>)?
  @State private var attempt = 0
  @Environment(\.scenePhase) private var phase

  var body: some View {
    let key = ClientsReadKey(grant: ClientsGrant(api), query: ["path": path, "cacheOnly": String(cacheOnly)])
    let resolved: Result<ChatValue, Error>? = result?.key == key
      ? result?.value
      : DevSnapshots.shared.cachedSync(api, path).map(Result.success)
    Group {
      if let resolved {
        switch resolved {
        case .success(let value): content(value)
        case .failure:
          VStack(alignment: .leading, spacing: 8) {
            Text(devText(errorKey))
            Button(devText("monitor.retry")) { attempt += 1 }.buttonStyle(.borderless)
          }
        }
      } else {
        ProgressView(devText(loadingKey))
      }
    }
    .task(id: DevReadTask(key: key, visible: visible && phase == .active, attempt: attempt, revision: revision)) {
      guard visible, phase == .active else { return }
      if result?.key != key, let cached = DevSnapshots.shared.cachedSync(api, path) {
        result = (key, .success(cached))
      } else if result?.key != key, let cached = await DevSnapshots.shared.read(api, path),
        !Task.isCancelled, api.isActive {
        result = (key, .success(cached))
      }
      guard !cacheOnly else { return }
      var forceNetwork = revision > 0 || attempt > 0
      while !Task.isCancelled {
        var wait: Duration? = .seconds(10)
        do {
          let value = try await DevSnapshots.shared.fetch(
            api, path, forceNetwork: forceNetwork, request: request
          )
          try Task.checkCancellation()
          guard api.isActive else { return }
          result = (key, .success(value))
          wait = every(value)
        } catch {
          guard !Task.isCancelled, api.isActive else { return }
          if let status = (error as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) {
            result = (key, .failure(error))
          } else if result?.key == key, case .success(let value) = result?.value {
            result = (key, .success(value.devDisplay))
          } else { result = (key, .failure(error)) }
        }
        forceNetwork = true
        guard let wait else { return }
        try? await Task.sleep(for: wait)
      }
    }
  }
}

private struct DevLoadDemandKey: Equatable {
  let grant: ClientsGrant
  let machines: [String]
  let visible: Bool
}

/// A computer sends its load only while somebody reads its monitor. While a list of
/// machines is in front, this reads each one's monitor at the pace computers upload,
/// so the load the machines read carries stays fresh. What the monitor answers is the
/// page's to draw; here only the asking matters.
struct DevLoadDemand: View {
  let api: ChatAPI
  let machines: [String]
  /// Whether each computer answered as online; nil when its reading could not be had.
  var answered: (String, Bool?) -> Void = { _, _ in }
  @Environment(\.nativeClientsPageVisible) private var visible

  var body: some View {
    Color.clear.frame(height: 0).accessibilityHidden(true)
      .task(id: DevLoadDemandKey(grant: ClientsGrant(api), machines: machines, visible: visible)) {
        guard visible, !machines.isEmpty else { return }
        while !Task.isCancelled, api.isActive {
          await withTaskGroup(of: (String, Bool?).self) { group in
            for machine in machines {
              group.addTask {
                let read = try? await api.get("/api/v1/executors/" + ClientsLink.segment(machine) + "/monitor")
                return (machine, read.map { $0["online"].yes })
              }
            }
            for await (machine, online) in group where !Task.isCancelled { answered(machine, online) }
          }
          try? await Task.sleep(for: .seconds(DevLoadDemand.interval))
        }
      }
  }

  /// Seconds between asks: `EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS`, the pace a computer uploads at.
  static let interval = 5
}

/// A short explanation under a group of rows, as the web's section descriptions are.
struct DevNote: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var tone: DevTone = .muted

  var body: some View {
    Text(text)
      .font(.footnote)
      .foregroundStyle(tone == .danger ? palette.danger : palette.textMuted)
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// A row that goes somewhere: its content, then the system's disclosure mark.
struct DevLinkRow<Label: View>: View {
  let action: () -> Void
  @ViewBuilder let label: () -> Label

  var body: some View {
    Button(action: action) {
      HStack(alignment: .center, spacing: 8) {
        label().frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
          .accessibilityHidden(true)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

/// Dev before the reader can reach any computer: what it shows, and the way to connect one.
struct DevDoorway: View {
  let navigate: (String) -> Void

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 12) {
        Image(systemName: "desktopcomputer").font(.largeTitle).accessibilityHidden(true)
        Text(devText("doorway.title")).font(.title3.weight(.semibold))
        Text(devText("doorway.body")).fixedSize(horizontal: false, vertical: true)
        // The button names the place, so a person knows they are leaving Dev.
        Button(devText("common.setupDoorway.action", ["place": [
          devText("shell.navigation.admin"), devText("shell.adminNav.adminNavigation.groups.computers")
        ].joined(separator: " › ")])) { navigate("/admin/computers") }
          .buttonStyle(.borderedProminent)
        if let guide = URL(string: "https://nessie.works/docs/executors") {
          Link(devText("doorway.guide"), destination: guide)
        }
      }
      .padding(.vertical, 8)
    }
  }
}
