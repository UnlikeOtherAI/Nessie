import SwiftUI

/// One T3 or native session row rendered in the exact T3 Code mobile layout:
/// project monogram badge with T3 color, title, status/relative time, computer,
/// PR count badge and provider/model icon.
struct DevT3SessionItem: Identifiable, Hashable {
  let id: String
  let title: String
  let machine: String
  let updatedAt: String
  let activityAt: String
  let section: String
  let status: String
  let workingStartedAt: String?
  let projectMonogram: String
  let projectColor: String
  let projectEmoji: String?
  let isScratch: Bool
  let provider: String
  let model: String
  let pullRequestCount: Int
  let sourceLabel: String?
  let openURL: URL?
  let watchPath: String?
}

enum DevT3SessionsModel {
  static func threadURL(environmentID: String, threadID: String) -> URL? {
    let encodedEnv = environmentID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentID
    let encodedThread = (threadID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? threadID)
      .replacingOccurrences(of: ".", with: "%2E")
    return URL(string: "https://app.t3.codes/threads/\(encodedEnv)/\(encodedThread)")
  }

  static func collect(from lists: [ChatValue]) -> [DevT3SessionItem] {
    var combined: [DevT3SessionItem] = []
    for list in lists {
      guard list["enabled"].yes, list["available"].yes, !list["serviceOnly"].yes else { continue }
      let snapshot = list["snapshot"]
      guard snapshot != .null else { continue }
      let envID = snapshot["environmentId"].text
      let executorID = list["executorId"].text
      let machine = list["label"].text
      for row in snapshot["rows"].items {
        let rowID = row["id"].text
        let url = threadURL(environmentID: envID, threadID: rowID)
        let encodedExec = executorID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? executorID
        let encodedRow = rowID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? rowID
        let watchPath = executorID.isEmpty ? nil : "/dev/\(encodedExec)/\(encodedRow)?source=local-t3"
        let running = row["running"].yes
        let section = row["section"].text.isEmpty ? (running ? "working" : "active") : row["section"].text
        let status = row["status"].text.isEmpty ? (running ? "working" : "ready") : row["status"].text
        let updatedAt = row["updatedAt"].text
        let activityAt = row["activityAt"].text.isEmpty ? updatedAt : row["activityAt"].text
        let icon = row["projectIcon"]
        let emoji = icon["kind"].text == "emoji" ? icon["emoji"].text : nil
        let isScratch = row["isScratch"].yes
          || (icon["kind"].text == "lucide" && icon["name"].text == "message-square-dashed")
        combined.append(DevT3SessionItem(
          id: url?.absoluteString ?? "\(envID):\(rowID)",
          title: row["title"].text.isEmpty ? "Untitled session" : row["title"].text,
          machine: machine,
          updatedAt: updatedAt,
          activityAt: activityAt,
          section: section,
          status: status,
          workingStartedAt: row["workingStartedAt"].text.isEmpty ? nil : row["workingStartedAt"].text,
          projectMonogram: row["projectMonogram"].text.isEmpty ? "T3" : row["projectMonogram"].text,
          projectColor: row["projectColor"].text.isEmpty ? "sky" : row["projectColor"].text,
          projectEmoji: emoji,
          isScratch: isScratch,
          provider: row["provider"].text,
          model: row["model"].text,
          pullRequestCount: row["pullRequestCount"].count,
          sourceLabel: nil,
          openURL: url,
          watchPath: watchPath
        ))
      }
    }
    combined.sort { ($0.updatedAt > $1.updatedAt) || ($0.updatedAt == $1.updatedAt && $0.id < $1.id) }
    var seen = Set<String>()
    return combined.filter { seen.insert($0.id).inserted }
  }

  static func nativeItems(from other: [ChatValue], includeSourceLabel: Bool) -> [DevT3SessionItem] {
    other.map { session in
      let source = session["source"].text
      let state = session["state"].text
      let waitingKind = session["waiting"]["kind"].text
      let status: String
      if waitingKind == "approval" { status = "approval" }
      else if !waitingKind.isEmpty { status = "input" }
      else if state == "starting" || state == "working" { status = "working" }
      else if state == "failed" { status = "failed" }
      else { status = "ready" }
      let provider = session["provider"].text.isEmpty ? source : session["provider"].text
      let monogram = source == "t3" ? "T3" : source == "claude" ? "CL" : "CX"
      let color = source == "t3" ? "sky" : source == "claude" ? "orange" : "emerald"
      return DevT3SessionItem(
        id: "native:\(source):\(session["id"].text)",
        title: session["title"].text,
        machine: session["machine"]["label"].text,
        updatedAt: session["updatedAt"].text,
        activityAt: session["updatedAt"].text,
        section: status == "working" ? "working" : "active",
        status: status,
        workingStartedAt: session["startedAt"].text.isEmpty ? nil : session["startedAt"].text,
        projectMonogram: monogram,
        projectColor: color,
        projectEmoji: nil,
        isScratch: false,
        provider: provider,
        model: session["model"].text,
        pullRequestCount: 0,
        sourceLabel: includeSourceLabel ? devWord("sessionSource", source) : nil,
        openURL: URL(string: session["openUrl"].text),
        watchPath: session["watchPath"].text.isEmpty ? nil : session["watchPath"].text
      )
    }
  }

  static func compactTime(_ raw: String) -> String {
    guard let date = DevTime.date(raw) else { return "" }
    let seconds = max(0, Int(Date().timeIntervalSince(date)))
    if seconds < 60 { return "now" }
    let minutes = seconds / 60
    if minutes < 60 { return "\(minutes)m" }
    let hours = minutes / 60
    if hours < 24 { return "\(hours)h" }
    let days = hours / 24
    if days < 7 { return "\(days)d" }
    let weeks = days / 7
    if weeks < 5 { return "\(weeks)w" }
    return "\(max(1, days / 30))mo"
  }

  static func projectColor(_ name: String) -> Color {
    switch name {
    case "red": return .red
    case "orange": return .orange
    case "amber", "yellow": return .yellow
    case "lime", "green": return .green
    case "emerald", "teal": return .mint
    case "cyan": return .cyan
    case "sky", "blue": return .blue
    case "indigo": return .indigo
    case "violet", "purple": return .purple
    case "fuchsia", "pink", "rose": return .pink
    default: return .gray
    }
  }
}

struct DevT3SessionRowView: View {
  @EnvironmentObject private var palette: ChatPalette
  let item: DevT3SessionItem
  let slim: Bool
  let onOpen: () -> Void

  private var isWorking: Bool {
    item.status == "working" || item.status == "preparing" || item.status == "waiting"
  }

  private var statusDisplay: (label: String, icon: String, color: Color)? {
    guard !slim else { return nil }
    switch item.status {
    case "approval": return ("Approval", "exclamationmark.shield.fill", .orange)
    case "input": return ("Input", "questionmark.circle.fill", .indigo)
    case "action": return ("Needs you", "person.crop.circle.badge.exclamationmark.fill", .indigo)
    case "request": return ("Request", "person.fill", .purple)
    case "preparing": return ("Setting up", "circle.dashed", .cyan)
    case "working":
      let dur = item.workingStartedAt.map { DevT3SessionsModel.compactTime($0) } ?? ""
      return (dur.isEmpty ? "Working" : "Working \(dur)", "circle.dashed", .cyan)
    case "waiting": return ("Waiting", "circle.dashed.inset.filled", palette.textMuted)
    case "failed": return ("Failed", "exclamationmark.circle.fill", .red)
    case "limited": return ("Limited", "exclamationmark.circle.fill", .orange)
    case "done": return ("Done", "checkmark.circle.fill", .green)
    case "woke": return ("Woke", "alarm.fill", .cyan)
    default: return nil
    }
  }

  private var providerSymbol: String {
    let key = item.provider.lowercased()
    if key.contains("antigravity") || key.contains("gemini") { return "sparkle" }
    if key.contains("claude") { return "sun.max.fill" }
    if key.contains("acp") { return "network" }
    if key.contains("terminal") { return "terminal" }
    return "cpu"
  }

  private var projectBadge: some View {
    Group {
      if item.isScratch {
        Image(systemName: "text.bubble")
          .font(.system(size: 12))
          .foregroundStyle(palette.textMuted)
          .frame(width: 22, height: 22)
      } else if let emoji = item.projectEmoji {
        Text(emoji).font(.system(size: 13)).frame(width: 22, height: 22)
      } else {
        let color = DevT3SessionsModel.projectColor(item.projectColor)
        Text(String(item.projectMonogram.prefix(2)).uppercased())
          .font(.system(size: 10, weight: .bold))
          .foregroundStyle(color)
          .frame(width: 22, height: 22)
          .background(color.opacity(0.2), in: RoundedRectangle(cornerRadius: 5))
      }
    }
    .opacity(slim || isWorking ? 0.7 : 1)
  }

  var body: some View {
    Button(action: onOpen) {
      if slim {
        HStack(spacing: 10) {
          projectBadge
          Text(item.title)
            .font(.subheadline)
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
          Spacer(minLength: 4)
          Text(DevT3SessionsModel.compactTime(item.activityAt))
            .font(.caption.monospacedDigit())
            .foregroundStyle(palette.textMuted)
        }
        .padding(.vertical, 2)
      } else {
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 10) {
            projectBadge
            Text(item.title)
              .font(.subheadline.weight(.medium))
              .foregroundStyle(palette.text)
              .opacity(isWorking ? 0.6 : 1)
              .lineLimit(1)
            Spacer(minLength: 4)
            if let status = statusDisplay {
              HStack(spacing: 4) {
                Image(systemName: status.icon).font(.system(size: 11, weight: .semibold))
                Text(status.label).font(.caption.weight(.semibold).monospacedDigit())
              }
              .foregroundStyle(status.color)
            } else {
              Text(DevT3SessionsModel.compactTime(item.activityAt))
                .font(.caption.monospacedDigit())
                .foregroundStyle(palette.textMuted)
            }
          }
          HStack(spacing: 6) {
            Image(systemName: "desktopcomputer").font(.system(size: 10)).foregroundStyle(palette.textMuted)
            Text(item.sourceLabel.map { "\(item.machine) · \($0)" } ?? item.machine)
              .font(.caption)
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
            Spacer(minLength: 4)
            if item.pullRequestCount > 0 {
              HStack(spacing: 2) {
                Image(systemName: "arrow.triangle.pull").font(.system(size: 10))
                Text("+\(item.pullRequestCount)").font(.caption.weight(.medium).monospacedDigit())
              }
              .foregroundStyle(.green)
            }
            Image(systemName: providerSymbol)
              .font(.system(size: 11))
              .foregroundStyle(item.provider.lowercased().contains("claude") ? .orange
                : item.provider.lowercased().contains("antigravity") ? .blue : palette.textMuted)
          }
          .padding(.leading, 32)
        }
        .padding(.vertical, 3)
      }
    }
    .buttonStyle(.plain)
  }
}

/// Renders T3 sessions (and unified chronological sessions when multiple sources exist) inside DevWorkPage.
struct DevLocalT3WorkSections: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let other: [ChatValue]
  let revision: Int
  let navigate: (String) -> Void
  @State private var workingExpanded = true
  @State private var snoozedExpanded = false
  @State private var settledExpanded = true
  @State private var settledLimit = 25

  private func open(_ item: DevT3SessionItem) {
    if let path = item.watchPath { navigate(path) }
    else if let url = item.openURL { openURL(url) }
  }

  var body: some View {
    DevRead(
      api: api,
      path: "/api/v1/executors/dev/machines/t3-sessions",
      loadingKey: "work.loading",
      errorKey: "work.loadError",
      revision: revision,
      every: { _ in .seconds(10) }
    ) { data in
      let t3Items = DevT3SessionsModel.collect(from: data.items)
      let hasMultiple = !t3Items.isEmpty && !other.isEmpty
      if hasMultiple {
        let all = (t3Items.map { item in
          DevT3SessionItem(
            id: item.id, title: item.title, machine: item.machine, updatedAt: item.updatedAt,
            activityAt: item.activityAt, section: item.section, status: item.status,
            workingStartedAt: item.workingStartedAt, projectMonogram: item.projectMonogram,
            projectColor: item.projectColor, projectEmoji: item.projectEmoji,
            isScratch: item.isScratch, provider: item.provider, model: item.model,
            pullRequestCount: item.pullRequestCount, sourceLabel: "T3 Code",
            openURL: item.openURL, watchPath: item.watchPath
          )
        } + DevT3SessionsModel.nativeItems(from: other, includeSourceLabel: true))
          .sorted { $0.updatedAt > $1.updatedAt }
        Section {
          ForEach(all) { item in
            DevT3SessionRowView(item: item, slim: false) { open(item) }
          }
        }
      } else if !t3Items.isEmpty {
        let active = t3Items.filter { $0.section == "pinned" || $0.section == "active" }
        let working = t3Items.filter { $0.section == "working" }
        let snoozed = t3Items.filter { $0.section == "snoozed" }
        let settled = t3Items.filter { $0.section == "settled" }
        if !active.isEmpty {
          Section {
            ForEach(active) { item in
              DevT3SessionRowView(item: item, slim: false) { open(item) }
            }
          }
        }
        if !working.isEmpty {
          Section {
            if workingExpanded {
              ForEach(working) { item in
                DevT3SessionRowView(item: item, slim: false) { open(item) }
              }
            }
          } header: {
            Button { workingExpanded.toggle() } label: {
              HStack {
                Text("Working")
                Spacer()
                Text("\(working.count)").monospacedDigit()
                Image(systemName: workingExpanded ? "chevron.down" : "chevron.right").font(.caption2)
              }
            }
            .buttonStyle(.plain)
          }
        }
        if !snoozed.isEmpty {
          Section {
            if snoozedExpanded {
              ForEach(snoozed) { item in
                DevT3SessionRowView(item: item, slim: false) { open(item) }
              }
            }
          } header: {
            Button { snoozedExpanded.toggle() } label: {
              HStack {
                Text("Snoozed")
                Spacer()
                Text("\(snoozed.count)").monospacedDigit()
                Image(systemName: snoozedExpanded ? "chevron.down" : "chevron.right").font(.caption2)
              }
            }
            .buttonStyle(.plain)
          }
        }
        if !settled.isEmpty {
          Section {
            if settledExpanded {
              ForEach(settled.prefix(settledLimit)) { item in
                DevT3SessionRowView(item: item, slim: true) { open(item) }
              }
              if settled.count > settledLimit {
                Button("Show more (\(settled.count - settledLimit) left)") {
                  settledLimit += 25
                }
                .font(.subheadline)
              }
            }
          } header: {
            Button { settledExpanded.toggle() } label: {
              HStack {
                Text("Settled")
                Spacer()
                Text("\(settled.count)").monospacedDigit()
                Image(systemName: settledExpanded ? "chevron.down" : "chevron.right").font(.caption2)
              }
            }
            .buttonStyle(.plain)
          }
        }
      } else if !other.isEmpty {
        let native = DevT3SessionsModel.nativeItems(from: other, includeSourceLabel: false)
          .sorted { $0.updatedAt > $1.updatedAt }
        Section {
          ForEach(native) { item in
            DevT3SessionRowView(item: item, slim: false) { open(item) }
          }
        } header: {
          Text(devText("native.otherSessions.title"))
        }
      }
    }
  }
}
