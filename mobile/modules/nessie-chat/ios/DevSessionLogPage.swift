import NessieUI
import SwiftUI

/// What one T3 Code session did for its ticket, oldest first: the instructions it was
/// given, what the agent said, and each command or tool with how it ended. Read-only:
/// The console opens separately if the computer also lists the session for this person.
struct DevSessionLogPage: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let sessionID: String
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var title = ""
  @State private var openInT3: URL?
  @State private var console: String?
  /// Earlier pages a person asked for, kept while the newest page re-reads itself.
  @State private var older: [ChatValue] = []
  /// The cursor before the earliest page shown; nil until an earlier page was read.
  @State private var olderCursor: String?
  @State private var readOlder = false
  @State private var olderPending = false
  @State private var olderFailed = false

  private var path: String { "/api/v1/executors/dev/sessions/" + ClientsLink.segment(sessionID) + "/log" }

  var body: some View {
    ThemedList {
      DevRead(
        api: api, path: path, loadingKey: "log.loading", errorKey: "log.loadError", revision: revision,
        // A thread that works is read again quickly; a settled one is read once.
        every: { value in
          ["working", "starting", "waiting"].contains(value["session"]["state"].text) ? .seconds(4) : nil
        }, content: { data in
        let session = data["session"]
        let cursor = readOlder ? olderCursor : data["olderCursor"].text
        let entries = DevSync.join(older, data["entries"].items).items
        Section {
          HStack(spacing: 8) {
            DevWords.sessionPill(session)
            Text([devWord("sessionRole", session["role"].text), session["machine"]["label"].text, session["model"].text]
              .filter { !$0.isEmpty }.joined(separator: " · "))
              .font(.subheadline).foregroundStyle(.secondary)
          }
          if let console {
            NessieButton(devText("ticket.openSession", ["title": session["title"].text]), variant: .plain) {
              navigate(console)
            }
          } else { DevNote(text: devText("log.readOnly")) }
          if session["organize"]["canOrganize"].yes {
            DevOrganizeMenu(
              api: api, subject: .session(session), ticketScope: true,
              navigate: navigate, moved: { revision += 1 },
              label: { NessieIcon(.more).frame(minWidth: 44, minHeight: 44) })
          }
        }
        .task(id: [session["openUrl"], session["machine"]["id"]]) {
          console = nil
          let route = await T3Destination.ticketRoute(api, session: session)
          if !Task.isCancelled { console = route }
        }
        .onAppear { adopt(session) }
        .onChange(of: session) { _, next in adopt(next) }
        Section {
          if let cursor, !cursor.isEmpty {
            Button(devText("log.earlier")) { loadOlder(cursor) }.disabled(olderPending)
          }
          if olderFailed { DevNote(text: devText("log.loadError"), tone: .danger) }
          if entries.isEmpty { Text(devText("log.empty")) }
          ForEach(entries, id: \.self) { DevLogEntry(entry: $0) }
        }
      })
    }
    .refreshable { revision += 1 }
    .navigationTitle(title.isEmpty ? devText("log.title") : title)
    .toolbar {
      if let openInT3 {
        Button { openURL(openInT3) } label: { Image(systemName: "arrow.up.right.square") }
          .accessibilityLabel(devText("ticket.openInT3"))
      }
    }
  }

  private func adopt(_ session: ChatValue) {
    title = session["title"].text
    let url = URL(string: session["openUrl"].text)
    openInT3 = url?.scheme == "https" ? url : nil
  }

  private func loadOlder(_ cursor: String) {
    guard !olderPending else { return }
    olderPending = true
    olderFailed = false
    Task { @MainActor in
      defer { olderPending = false }
      do {
        let page = try await DevSnapshots.shared.earlierLog(api, path: path, cursor: cursor)
        guard api.isActive else { return }
        older = page["entries"].items + older
        olderCursor = page["olderCursor"].text
        readOlder = true
      } catch {
        if api.isActive { olderFailed = true }
      }
    }
  }
}

private struct DevLogEntry: View {
  @EnvironmentObject private var palette: ChatPalette
  let entry: ChatValue
  @State private var showsOutput = false

  private var when: String { DevTime.dateTime(entry["at"].text) }

  var body: some View {
    let kind = entry["kind"].text
    if kind == "status" {
      Text([when, entry["text"].text]
          .filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.caption).foregroundStyle(palette.textMuted)
    } else {
      VStack(alignment: .leading, spacing: 6) {
        header(kind)
        if !entry["text"].text.isEmpty {
          Text(entry["text"].text).font(.subheadline).textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
        }
        let output = entry["tool"]["output"].text
        if !output.isEmpty {
          DisclosureGroup(devText("log.output"), isExpanded: $showsOutput) {
            Text(output).font(.caption.monospaced()).textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(10)
              .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8))
          }
          .font(.subheadline)
        }
      }
      .padding(.vertical, 2)
    }
  }

  /// Who spoke or which tool ran, how it ended, when, and whether the text was shortened.
  private func header(_ kind: String) -> some View {
    let tool = entry["tool"]
    let name = kind == "tool" && !tool["name"].text.isEmpty ? tool["name"].text : devWord("log.kind", kind)
    let status = tool["status"].text
    return HStack(spacing: 8) {
      Text(name).font(.caption.weight(.semibold)).lineLimit(1)
      if !status.isEmpty {
        DevPill(text: devWord("log.tool", status), tone: status == "failed" ? .danger :
                  status == "succeeded" ? .success : .info)
      }
      Text([when, entry["truncated"].yes ? devText("log.shortened") : ""]
          .filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.caption).foregroundStyle(palette.textMuted)
    }
  }
}
