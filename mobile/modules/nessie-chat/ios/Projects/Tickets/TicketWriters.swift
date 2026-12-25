import NessieUI
import OSLog
import SwiftUI

/// The coding sessions writing the code for the work shown above them: each row says its state, its
/// role and where it runs, and opens the ticket's page in Dev.
struct TicketWriters: View {
  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  @ObservedObject var store: TicketStore
  let workIDs: [String]

  @State private var sessions: [ChatValue] = []

  private var writers: [ChatValue] {
    sessions.filter { workIDs.contains($0["lineage"]["workId"].text) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      ForEach(writers, id: \.id) { session in
        NessieListRow(
          session["title"].text.isEmpty ? devWord("sessionRole", session["role"].text) : session["title"].text,
          subtitle: devDetails(
            devWord("sessionRole", session["role"].text),
            session["machine"]["label"].text.isEmpty
              ? devWord("sessionSource", session["source"].text) : session["machine"]["label"].text),
          meta: DevWords.sessionPill(session).text,
          leading: .icon(.code), accessory: store.onOpenRoute == nil ? .none : .chevron
        ) {
          store.onOpenRoute?("/dev/work/" + ClientsLink.segment(store.taskID ?? ""))
        }
        VStack(alignment: .leading, spacing: NessieSpace.s0) {
          ForEach(Self.lineage(session["lineage"]), id: \.self) { line in
            Text(line).nessieText(.caption, .inkMuted)
          }
        }
        .nessiePageMargin()
      }
    }
    .task(id: store.revision) { await load() }
  }

  /// Where the code goes and which session, model and effort write it, line by line as on the web.
  static func lineage(_ row: ChatValue) -> [String] {
    var lines: [String] = []
    if !row["branch"].text.isEmpty {
      let head = String(row["head"].text.prefix(12))
      let branch = row["repository"].text + " · " + row["branch"].text + " → " + row["base"].text
      lines.append(head.isEmpty ? branch : branch + " · " + head)
    }
    let thread = row["threadId"].text.isEmpty ? row["requestKey"].text : row["threadId"].text
    let threads = [row["parentThreadId"].text, thread].filter { !$0.isEmpty }.joined(separator: " → ")
    lines.append(
      ticketsText("writer.session") + " · " + threads + " · " + ticketsText("writer.generation") + " "
        + String(row["generation"].count))
    for (word, model, effort) in [
      ("writer.configured", "configuredModel", "configuredEffort"),
      ("writer.observed", "observedModel", "observedEffort")
    ] {
      let named = row[model].text.isEmpty ? "—" : row[model].text
      let worked = row[effort].text.isEmpty ? "—" : row[effort].text
      lines.append(ticketsText(word) + " · " + named + " / " + worked)
    }
    return lines
  }

  /// A team without Dev names no writers, and neither does a reader the server refuses, as on the web.
  private func load() async {
    do {
      guard try await store.readsDev() else {
        sessions = []
        return
      }
      sessions = try await store.readWriters()
    } catch is CancellationError {
      return
    } catch {
      Self.log.notice("The ticket's writers were not read: \(error.localizedDescription, privacy: .public)")
    }
  }
}
