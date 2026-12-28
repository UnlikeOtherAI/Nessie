import NessieUI
import SwiftUI

/// How one coding session stands and where it belongs, as the head of the web's watch screen says it.
struct DevSessionHeader: View {
  @Environment(\.openURL) private var openURL
  let data: ChatValue

  private var session: ChatValue { data["session"] }
  private var computer: String {
    data["executorLabel"].text.isEmpty ? devText("chat.remoteComputer") : data["executorLabel"].text
  }
  private var program: String { DevSessionNotice.program(session["agent"].text) }

  /// What it waits on its owner for says more than "working".
  private var standing: (text: String, tone: NessieTone)? {
    let status = session["status"].text
    guard !status.isEmpty, data["online"].yes || session["pending"] == .null else { return nil }
    let pending = session["pending"]
    if pending != .null && data["online"].yes {
      let answerable = pending["answerable"].yes
      return (answerable ? devText("row.pending." + pending["kind"].text)
                : devText("row.pendingElsewhere", ["program": program]),
              answerable && data["canInteract"].yes ? .warning : .neutral)
    }
    let tones: [String: NessieTone] = [
      "failed": .danger, "interrupted": .warning, "waiting_for_input": .info, "working": .accent
    ]
    return (devText("statusSentences.session." + status + ".label"), tones[status] ?? .neutral)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        if let standing { NessiePill(standing.text, tone: standing.tone) }
        DevNote(text: devText(data["online"].yes ? "chat.connected" : "chat.disconnected", ["computer": computer]))
      }
      if session != .null {
        DevNote(text: devDetails(
          devText("watch.facts", ["folder": session["root"].text, "program": program]),
          session["origin"].text == "external" ? devText("watch.existing") : ""))
      }
      if data["transcriptVersion"].count == 2 { running }
    }
  }

  /// The pull request or branch, the model and when the turn started; told only by a streaming computer.
  @ViewBuilder private var running: some View {
    let request = session["pullRequest"].text
    if let url = URL(string: request), url.scheme == "https" {
      NessieButton(devText("chat.transcript.pullRequest", ["number": url.lastPathComponent]),
                   variant: .plain, size: .compact) { openURL(url) }
    }
    let since = session["workingSince"].text
    let facts = devDetails(
      request.isEmpty ? session["branch"].text : "", session["model"].text,
      since.isEmpty ? "" : devText("chat.transcript.startedAt", ["when": DevTime.relative(since)]))
    if !facts.isEmpty { DevNote(text: facts) }
  }
}

/// One line of a coding session's conversation: words as Markdown, a tool folded under its name.
struct DevTranscriptEntry: View {
  let kind: String
  let role: String
  let name: String
  let text: String
  let when: String
  var turn = ""
  @State private var expanded = false

  var body: some View {
    switch kind {
    case "turn_started", "turn_ended":
      DevNote(text: devText("chat.transcript." + kind, ["turn": turn]))
    case "message", "text", "":
      DevT3Bubble(user: role == "user", text: text, when: when, channel: true)
    default:
      NessieDisclosure(label, isExpanded: $expanded) { NessieCodeBlock(text) }
    }
  }

  private var label: String {
    let part = devWord("chat.part", kind)
    return name.isEmpty ? part : devDetails(part, name)
  }
}

/// A streamed transcript's events as the rows the web draws: one per entry, a turn's edges included.
enum DevTranscript {
  struct Row: Identifiable {
    let id: String
    let entry: ChatValue
    let when: String
  }

  static func rows(_ page: ChatValue) -> [Row] {
    var order: [String] = []
    var rows: [String: Row] = [:]
    for event in page["events"].items {
      let item = event["entry"]
      let key = item.id.isEmpty ? "seq:" + String(event["seq"].count) : item.id
      if rows[key] == nil { order.append(key) }
      let prefix = item["mode"].text == "append" ? rows[key]?.entry["text"].text ?? "" : ""
      rows[key] = Row(
        id: key, entry: item.devReplacing(["text": .string(prefix + item["text"].text)]), when: event["at"].text)
    }
    return order.compactMap { rows[$0] }
  }
}
