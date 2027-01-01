import SwiftUI

/// The web's words with their `{{name}}` values filled in.
private func runWord(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(L(key)) { $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value) }
}

/// What started a run: the triggers or managed sources the server names for it. Nothing when there are none.
struct RunStartedByRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let run: String
  let open: (String) -> Void
  @State private var sources: [Source] = []

  private struct Source: Identifiable {
    let id: String
    let label: String
    let href: String
  }

  private static func source(_ entry: ChatValue) -> Source? {
    let managed = entry["managedSource"]
    if managed != .null {
      let words = [
        "crmWatch": "watch.open", "ownerSms": "numberMyPersonal",
        "guestBooking": "managedSource.guestBooking", "agentEmail": "email.openMailbox"
      ]
      let href = managed["href"].text
      guard let word = words[managed["kind"].text],
        ["/comms/records/deepcrm/", "/admin/teams/", "/admin/agents/"].contains(where: href.hasPrefix)
      else { return nil }
      return Source(id: managed["kind"].text + ":" + href, label: L(word), href: href)
    }
    let trigger = entry["triggerId"].text
    let encoded = trigger.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    guard !trigger.isEmpty, let encoded else { return nil }
    let name = entry["name"].text
    let label = entry["privateManualStart"].yes ? L("detail.privateManualStart")
      : name.isEmpty ? L("child.thoughtProcess.trigger") : name
    return Source(id: trigger, label: label, href: "/admin/automations/triggers/" + encoded)
  }

  var body: some View {
    Group {
      if !sources.isEmpty {
        VStack(alignment: .leading, spacing: 4) {
          Text(L("child.thoughtProcess.startedBy")).font(.subheadline).foregroundStyle(palette.textMuted)
          ForEach(sources) { source in
            Button(source.label) { open(source.href) }.buttonStyle(.borderless).tint(palette.link)
          }
        }.listRowBackground(palette.surface)
      } else {
        LoadStandIn()
      }
    }.task(id: [run, String(api.credentialRevision)]) {
      sources = []
      guard let found = try? await api.get("/api/v1/agents/runs/" + run + "/started-by", forceNetwork: true),
        !Task.isCancelled
      else { return }
      var next: [Source] = []
      for source in found.items.compactMap(Self.source) {
        if let index = next.firstIndex(where: { $0.id == source.id }) {
          next[index] = source
        } else {
          next.append(source)
        }
      }
      sources = next
    }
  }
}

/// Where a finished run's time went, for a platform operator only: the web's Timing section.
struct RunTimingRows: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let run: String
  @State private var shown = false
  @State private var stages: ChatValue?
  @State private var failed = false

  var body: some View {
    Group {
      if shown {
        Section {
          if failed {
            note("runTiming.loadFailed")
          } else if let stages {
            if stages == .null {
              note("runTiming.unavailable")
            } else {
              line(RunTimingLine(id: "total", label: runWord("runTiming.total", [
                "total": RunTimingLine.duration(RunTimingLine.value(stages["deliveredMs"]) ?? 0)
              ])))
              ForEach(RunTimingLine.lines(stages)) { line($0) }
            }
          } else {
            note("runTiming.loading")
          }
        } header: {
          Text(L("runTiming.title"))
        }.listRowBackground(palette.surface)
      } else {
        LoadStandIn()
      }
    }.task(id: [run, String(api.credentialRevision)]) {
      shown = false
      stages = nil
      failed = false
      guard let viewer = try? await api.get("/api/auth/me"), viewer["user"]["superAdmin"].yes, !Task.isCancelled
      else { return }
      shown = true
      do {
        let id = run.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-")))
        let page = try await api.get(
          "/api/v1/billing-platform/ledger/runs/timing?runId=" + (id ?? run) + "&limit=1", forceNetwork: true)
        stages = page["runs"].items.first?["stages"] ?? .null
      } catch {
        if !Task.isCancelled { failed = true }
      }
    }
  }

  private func note(_ key: String) -> some View {
    Text(L(key)).font(.footnote).foregroundStyle(palette.textMuted)
  }

  private func line(_ line: RunTimingLine) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(line.label).font(.subheadline).foregroundStyle(palette.text)
        ForEach(line.details, id: \.self) { Text($0).font(.caption).foregroundStyle(palette.textMuted) }
      }
      Spacer(minLength: 0)
      if let time = line.time {
        Text(time).font(.subheadline.monospacedDigit()).foregroundStyle(palette.textMuted)
      }
    }
  }
}

/// The rows of `run-timing-presentation.ts`, in the order the run lived them.
struct RunTimingLine: Identifiable {
  let id: String
  let label: String
  var details: [String] = []
  var time: String?

  static func value(_ value: ChatValue) -> Double? {
    if case .number(let number) = value { return number }
    return nil
  }

  static func duration(_ milliseconds: Double) -> String {
    let length = max(0, milliseconds)
    func unit(_ value: Double, _ unit: UnitDuration, _ digits: Int) -> String {
      Measurement(value: value, unit: unit).formatted(
        .measurement(
          width: .narrow, usage: .asProvided,
          numberFormatStyle: .number.precision(.fractionLength(0...digits))
        ).locale(chatLocale()))
    }
    if length < 1000 { return unit(length.rounded(), .milliseconds, 0) }
    if length < 60_000 { return unit(length / 1000, .seconds, 1) }
    return unit(length / 60_000, .minutes, 1)
  }

  private static func count(_ value: Double) -> String {
    value.formatted(.number.locale(chatLocale()))
  }

  private static func span(_ start: Double, _ end: Double) -> Double { max(0, (end - start).rounded()) }

  private static func call(_ attempt: ChatValue, _ index: Int) -> RunTimingLine {
    let dispatched = value(attempt["dispatchedMs"]) ?? 0
    let accepted = value(attempt["acceptedMs"])
    var details = [runWord("runTiming.startedAt", ["at": duration(dispatched)])]
    if let pickedUp = value(attempt["leasedMs"]) ?? accepted {
      details.append(runWord("runTiming.computerTook", ["wait": duration(span(dispatched, pickedUp))]))
    }
    if let frame = value(attempt["firstFrameMs"]) {
      details.append(runWord("runTiming.firstOutput", ["wait": duration(span(accepted ?? dispatched, frame))]))
    }
    if let generation = value(attempt["generationMs"]) {
      details.append(runWord("runTiming.modelTime", ["time": duration(generation)]))
    }
    var tokens: [String: Double] = [:]
    if case .object(let adapters) = attempt["promptTokensByAdapter"] {
      tokens = adapters.compactMapValues(value)
    }
    let prompt = tokens.values.reduce(0, +)
    if prompt > 0 { details.append(runWord("runTiming.promptTokens", ["tokens": count(prompt)])) }
    if let budget = value(attempt["memoryBudgetTokens"]) {
      let memory = ["memory_cards", "memory_procedures", "memory_thoughts", "memory_learned"]
      let used = memory.reduce(0) { $0 + (tokens[$1] ?? 0) }
      details.append(runWord("runTiming.memory.total", ["budget": count(budget), "tokens": count(used)]))
      for section in memory + ["todo_facts", "admitted_checkpoint"] {
        details.append(runWord("runTiming.memory.section." + section, ["tokens": count(tokens[section] ?? 0)]))
      }
    }
    let purpose = attempt["purpose"].text.isEmpty ? "unfinished" : attempt["purpose"].text
    return RunTimingLine(
      id: "call-\(index)",
      label: runWord("runTiming.call." + purpose, ["lane": L("runTiming.lane." + attempt["lane"].text)]),
      details: details, time: duration(span(dispatched, value(attempt["resultMs"]) ?? dispatched)))
  }

  static func lines(_ stages: ChatValue) -> [RunTimingLine] {
    func line(_ id: String, _ start: Double, _ end: Double) -> RunTimingLine {
      RunTimingLine(id: id, label: L("runTiming.stage." + id), time: duration(span(start, end)))
    }
    var lines: [RunTimingLine] = []
    let claimed = value(stages["runClaimedMs"]) ?? 0
    let setup = value(stages["setupDoneMs"])
    let created = value(stages["runCreatedMs"]) ?? value(stages["decidedMs"])
    if let decide = value(stages["decideClaimedMs"]) {
      lines.append(line("pickedUp", 0, decide))
      lines.append(line("deciding", decide, created ?? decide))
    }
    lines.append(line("queued", created ?? 0, claimed))
    if let setup { lines.append(line("setup", claimed, setup)) }
    let attempts = stages["attempts"].items
    lines += attempts.enumerated().map { call($0.element, $0.offset) }
    if stages["deliveryUnmeasured"] == .flag(true) { return lines }
    let last = attempts.reduce(max(claimed, setup ?? claimed)) { max($0, value($1["resultMs"]) ?? 0) }
    lines.append(line("delivering", last, value(stages["deliveredMs"]) ?? last))
    return lines
  }
}
