import NessieUI
import SwiftUI

/// What the reader opens over the message, one at a time.
enum ReachReaderPanel {
  case schedule, sendBack, history, reasons, signature

  var title: String {
    switch self {
    case .schedule: reachText("b.actions.schedule")
    case .sendBack: reachText("b.actions.sendBack")
    case .history: reachText("b.history.title")
    case .reasons: reachText("b.brief.title")
    case .signature: reachText("s.library.myChoice")
    }
  }
}

/// When the message goes. It opens on the time the agent suggested, if that is still ahead.
struct ReachSchedulePanel: View {
  let item: ChatValue
  @Binding var date: Date

  var body: some View {
    if let suggested = reachDate(item["suggestedSendAt"].text), suggested > Date() {
      Text(reachText("b.notice.suggested", ["when": suggested.formatted(), "agent": item["agent"].label]))
        .nessieText(.label, .inkMuted)
        .nessiePageMargin()
    }
    NessieDateField(
      reachText("b.schedule.when"), selection: $date, mode: .dateTime, in: Date()...Self.latest)
      .nessiePageMargin()
  }

  static var latest: Date { Date().addingTimeInterval(90 * 86400) }
}

struct ReachSendBackPanel: View {
  @Binding var note: String
  @Binding var everyWaiting: Bool
  /// How many more messages of the same request still wait.
  let others: Int

  var body: some View {
    NessieFormField(reachText("b.sendBack.note")) {
      NessieTextArea(reachText("b.sendBack.note"), text: $note)
    }
    .nessiePageMargin()
    if others > 0 {
      NessieSwitchRow(
        reachText(others == 1 ? "b.sendBack.every_one" : "b.sendBack.every_other", ["count": "\(others)"]),
        isOn: $everyWaiting)
    }
  }
}

/// Why the agent prepared the message: its reason, what it found and where.
struct ReachReasonsPanel: View {
  @Environment(\.openURL) private var openURL
  let item: ChatValue
  let navigate: (String) -> Void

  var body: some View {
    ForEach([item["reason"].text] + item["findings"].items.map { $0["text"].text }, id: \.self) { words in
      if !words.isEmpty {
        Text(words).nessieText(.body, .ink).textSelection(.enabled).nessiePageMargin()
      }
    }
    VStack(spacing: NessieSpace.s0) {
      ForEach(item["evidence"].items, id: \.id) { evidence in
        NessieListRow(
          evidence.label, subtitle: evidence["detail"].text, leading: .icon(.link),
          accessory: open(evidence) == nil ? .none : .chevron, action: open(evidence))
      }
    }
  }

  private func open(_ evidence: ChatValue) -> (() -> Void)? {
    let href = evidence["href"].text
    if href.hasPrefix("/") && !href.hasPrefix("//") { return { navigate(href) } }
    guard let url = URL(string: href), url.scheme == "https" else { return nil }
    return { openURL(url) }
  }
}

struct ReachSignaturePanel: View {
  let signature: ReachSignatureState
  let choose: (String) -> Void

  var body: some View {
    let chosen = signature.catalog["signatureId"].text
    VStack(spacing: NessieSpace.s0) {
      NessieChoiceRow(reachText("s.library.default"), isSelected: chosen.isEmpty) { choose("") }
      ForEach(signature.choices, id: \.id) { template in
        NessieChoiceRow(template.label, isSelected: chosen == template.id) { choose(template.id) }
      }
    }
    .disabled(signature.busy)
  }
}
