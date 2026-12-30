import SwiftUI

/// What a session's tools open, on the sheet T3 gives its files: a bold title with what it is about, and Close.
struct T3SessionSheet: View {
  @Environment(\.t3Look) private var look
  @Environment(\.dismiss) private var dismiss
  let model: T3SessionModel
  let kind: String
  let navigate: (String) -> Void

  private var thread: URL? {
    DevT3SessionsModel.threadURL(environmentID: model.detail["environmentId"].text, threadID: model.threadID)
  }

  @State private var computer: ChatValue?

  private var title: String {
    switch kind {
    case "computers": computer?["label"].text ?? devText("sections.computers")
    case "agents": model.drawing?.labels.agentList ?? ""
    default: devWord("t3Session.drawers", kind)
    }
  }

  private var subject: String {
    let branch = model.session["branch"].text
    let count = model.session["pullRequestCount"].count
    return switch kind {
    case "agents": model.title
    case "computers": ""
    case "terminal": model.detail["machineLabel"].text
    case "branches": devDetails(
      branch.isEmpty ? devText("t3Session.drawers.defaultBranch") : branch,
      count >= 1 ? devCount("t3Session.drawers.prCount", count) : "")
    default: model.session["projectTitle"].text
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        if computer != nil {
          Button { computer = nil } label: {
            T3Symbol("chevron.left", 17, .medium).foregroundStyle(look[.foreground])
              .frame(width: 36, height: 44).contentShape(Rectangle())
          }.buttonStyle(.nessieFade).accessibilityLabel(devText("t3Session.back"))
        }
        VStack(alignment: .leading, spacing: 0) {
          Text(title).t3Text(.title, .bold).accessibilityAddTraits(.isHeader)
          if !subject.isEmpty { Text(subject).t3Text(.small, .regular, .muted).textSelection(.enabled) }
        }.lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        Button { dismiss() } label: {
          T3Symbol("xmark", 18, .medium).foregroundStyle(look[.foreground])
            .frame(width: 44, height: 44).contentShape(Circle())
        }.buttonStyle(.plain).t3Glass(look, in: Circle()).accessibilityLabel(L("Close"))
      }.padding(.leading, 17.5).padding(.trailing, 16).padding(.top, 18).padding(.bottom, 8)
      if kind == "agents" {
        T3Agents(model: model)
      } else if kind == "computers" {
        T3Computers(model: model, computer: $computer, navigate: navigate)
      } else if kind == "terminal" {
        VStack(spacing: 0) {
          Button { navigate(DevRoute.machine(model.executorID, view: "sessions")) } label: {
            line("desktopcomputer", devText("t3Session.drawers.openComputer"), "chevron.right")
          }
          if let thread {
            Rectangle().fill(look[.separator]).frame(height: 1).padding(.leading, 46)
            Link(destination: thread) { line("terminal", devText("ticket.openInT3"), "arrow.up.right") }
          }
        }
        .buttonStyle(.nessieFade).background(look[.grouped], in: .rect(cornerRadius: 20))
        .padding(.horizontal, 16).padding(.top, 8)
        Spacer(minLength: 0)
      } else {
        T3Inspection(model: model, changes: kind == "branches", thread: thread)
      }
    }
    .background(look[.screen].ignoresSafeArea())
    .presentationDetents(kind == "terminal" ? [.height(240), .large] : [.fraction(0.6), .large])
    .presentationDragIndicator(.visible)
    .accessibilityIdentifier("nessie.t3.sheet." + kind)
  }

  private func line(_ symbol: String, _ words: String, _ end: String) -> some View {
    HStack(spacing: 12) {
      T3Symbol(symbol, 18).foregroundStyle(look[.muted])
      Text(words).t3Text(.body).frame(maxWidth: .infinity, alignment: .leading)
      T3Symbol(end, 12, .medium).foregroundStyle(look[.tertiary])
    }.padding(.horizontal, 16).frame(minHeight: 50).contentShape(Rectangle())
  }
}

/// A sheet can offer another read and, for files, the full thread on T3 Code.
struct T3SheetSays: View {
  @Environment(\.t3Look) private var look
  let words: String
  var thread: URL?
  var again: (() -> Void)?

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(words).t3Text(.label, .regular, .muted)
      HStack(spacing: 8) {
        if let again { Button(action: again) { pill(devText("monitor.retry")) } }
        if let thread { Link(destination: thread) { pill(devText("ticket.openInT3")) } }
      }.buttonStyle(.nessieFade)
    }
    .padding(.horizontal, 17.5).padding(.top, 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private func pill(_ words: String) -> some View {
    Text(words).t3Text(.label, .medium).padding(.horizontal, 18).frame(minHeight: 40)
      .background(look[.grouped], in: Capsule()).contentShape(Capsule())
  }
}

/// What T3 Code on the computer answers about a session's files or its changes.
private struct T3Inspection: View {
  @Environment(\.t3Look) private var look
  let model: T3SessionModel
  let changes: Bool
  let thread: URL?
  @State private var files: [T3FileLine]?
  @State private var changed: [T3ChangedFile]?
  @State private var failed = false
  @State private var attempt = 0
  /// Unfolded folders, or opened files with how many of their lines are shown.
  @State private var open: [String: Int] = [:]
  @State private var find = ""
  private static let lines = 200

  private struct Question: Hashable {
    let open: [String: Int]
    let find: String
  }

  /// The computer lists the files of a session that has a folder of its own.
  private var listed: Bool {
    model.detail["bridgeReady"].yes && model.currentRead
      && (changes || !model.detail["thread"]["worktreePath"].text.isEmpty)
  }

  var body: some View {
    Group {
      if !listed {
        says(devText(changes ? "t3Session.drawers.emptyDiff" : "t3Session.drawers.noFiles"))
      } else if failed {
        says(devText("t3Session.drawers.loadFailed"), again: true)
      } else if let files {
        VStack(spacing: 0) {
          ScrollView {
            LazyVStack(spacing: 0) { ForEach(files) { file(_: $0) } }.padding(.vertical, 8)
          }.scrollDismissesKeyboard(.interactively)
          T3SearchField(prompt: L("Search"), text: $find)
        }
        .ignoresSafeArea(.container, edges: .bottom)
        .overlay { if files.isEmpty { says(devText("t3Session.drawers.noFiles")) } }
      } else if let changed {
        if changed.isEmpty {
          says(devText("t3Session.drawers.emptyDiff"))
        } else {
          ScrollView {
            LazyVStack(spacing: 0) { ForEach(changed) { change(_: $0) } }.padding(.vertical, 8)
          }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .task(id: attempt) { if listed { await load() } }
    .onChange(of: Question(open: open, find: find)) { Task { await draw() } }
  }

  private func says(_ words: String, again: Bool = false) -> some View {
    T3SheetSays(words: words, thread: thread, again: again ? { attempt += 1 } : nil)
  }

  private func load() async {
    failed = false
    do {
      let kind = changes ? "diff" : "workspace"
      let result = try await model.api.get(model.path + "/inspect", "POST", ["kind": kind])["result"]
      try Task.checkCancellation()
      await draw(changes
        ? ["diff": .string(result.text.isEmpty ? result["diff"].text : result.text)] : ["entries": result["entries"]])
    } catch { failed = !Task.isCancelled }
  }

  private func draw(_ fields: [String: ChatValue] = [:]) async {
    var ask = fields
    if changes {
      ask["open"] = .object(open.mapValues { .number(Double($0)) })
      if let drawn: [T3ChangedFile] = try? await model.ask("changes", ask) { changed = drawn }
    } else {
      ask["open"] = .array(open.keys.sorted().map { .string($0) })
      ask["find"] = .string(find)
      if let drawn: [T3FileLine] = try? await model.ask("files", ask) { files = drawn }
    }
  }

  private func toggle(_ id: String) {
    if open.removeValue(forKey: id) == nil { open[id] = Self.lines }
  }

  private func file(_ line: T3FileLine) -> some View {
    Button { toggle(line.id) } label: {
      HStack(spacing: 7) {
        if let unfolded = line.open {
          T3Symbol(unfolded ? "chevron.down" : "chevron.right", 12).foregroundStyle(look[.muted])
        } else { Color.clear.frame(width: 12, height: 12) }
        if let icon = line.icon { T3FileIcon(name: icon, size: 17) } else {
          T3Symbol("folder", 17).foregroundStyle(look[.tertiary])
        }
        Text(line.name).t3Text(.label, .medium, line.ignored == true ? .tertiary : .foreground).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.leading, 8 + CGFloat(line.depth) * 18).padding(.trailing, 8).padding(.horizontal, 7)
      .frame(height: 46 * max(1, look.scale)).contentShape(Rectangle())
    }.buttonStyle(.nessieFade).disabled(line.open == nil || !find.isEmpty)
  }

  private func change(_ file: T3ChangedFile) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { toggle(file.id) } label: {
        HStack(spacing: 7) {
          T3Symbol(file.lines == nil ? "chevron.right" : "chevron.down", 12).foregroundStyle(look[.muted])
          T3FileIcon(name: file.icon, size: 17)
          VStack(alignment: .leading, spacing: 0) {
            Text(file.name).t3Text(.label, .medium)
            if !file.folder.isEmpty { Text(file.folder).t3Text(.tiny, .regular, .muted).truncationMode(.head) }
          }.lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          HStack(spacing: 5) {
            if file.added > 0 { Text("+\(file.added)").t3Text(.small, .medium, .emerald) }
            if file.removed > 0 { Text("−\(file.removed)").t3Text(.small, .medium, .rose) }
          }.monospacedDigit()
        }
        .padding(.horizontal, 15).frame(height: 50 * max(1, look.scale)).contentShape(Rectangle())
      }.buttonStyle(.nessieFade).accessibilityElement(children: .combine)
      if let lines = file.lines, !lines.isEmpty {
        T3ChangeLines(lines: lines)
        if let more = file.more {
          Button { open[file.id, default: Self.lines] += Self.lines * 2 } label: {
            Text(more).t3Text(.label, .regular, .muted).padding(.horizontal, 15).frame(minHeight: 44)
              .contentShape(Rectangle())
          }.buttonStyle(.nessieFade)
        }
      }
    }
  }
}

/// The changed lines of one file. They keep their length and scroll sideways together.
private struct T3ChangeLines: View {
  @Environment(\.t3Look) private var look
  let lines: [T3ChangedFile.Line]
  @State private var room: CGFloat = 0

  var body: some View {
    ScrollView(.horizontal) {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
          let ink: T3Look.Ink = line.kind == "added" ? .emerald : line.kind == "removed" ? .rose : .muted
          HStack(spacing: 8) {
            Text(line.at.map(String.init) ?? "⋯").foregroundStyle(look[.tertiary])
              .frame(width: 42 * look.scale, alignment: .trailing)
            Text(line.text.isEmpty ? " " : line.text)
              .foregroundStyle(look[line.kind == "gap" || line.kind == "same" ? .muted : .foreground])
          }
          .font(look.font(.tiny, .regular, mono: true)).fixedSize().padding(.trailing, 16)
          .frame(height: 18 * look.scale).frame(maxWidth: .infinity, alignment: .leading)
          .background(look[ink].opacity(line.kind == "added" || line.kind == "removed" ? 0.13 : 0))
          .accessibilityElement(children: .combine)
        }
      }.padding(.vertical, 6).frame(minWidth: room, alignment: .leading).textSelection(.enabled)
    }
    .scrollIndicators(.hidden).background(look[.code])
    .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { room = $0 }
  }
}

/// T3's search field, at the foot of the sheets that search. What holds it runs to the foot of the sheet.
struct T3SearchField: View {
  @Environment(\.t3Look) private var look
  let prompt: String
  @Binding var text: String
  @FocusState private var focused: Bool

  var body: some View {
    HStack(spacing: 8) {
      T3Symbol("magnifyingglass", 17, .medium).foregroundStyle(look[.foreground])
      TextField(prompt, text: $text, prompt: Text(prompt).foregroundStyle(look[.muted]))
        .font(.system(size: 17 * look.scale)).foregroundStyle(look[.foreground]).focused($focused)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .submitLabel(.search)
      if !text.isEmpty {
        Button { text = "" } label: {
          T3Symbol("xmark.circle.fill", 16).foregroundStyle(look[.muted])
            .frame(minWidth: 28, minHeight: 28)
        }.buttonStyle(.nessieFade).accessibilityLabel(L("Clear"))
      }
    }
    .padding(.horizontal, 17).frame(minHeight: 45)
    .background(look[.grouped], in: Capsule())
    // At rest it stands as far from the foot of the sheet as from its sides.
    .padding(.horizontal, 27).padding(.top, 14).padding(.bottom, focused ? 8 : 28)
  }
}
