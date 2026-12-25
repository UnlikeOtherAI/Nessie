import NessieUI
import SwiftUI

/// What the reader opens over the message, one at a time.
enum ReachReaderPanel {
  case schedule, sendBack

  var title: String {
    switch self {
    case .schedule: reachText("b.schedule.confirm")
    case .sendBack: reachText("b.sendBack.submit")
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

/// Inline bottom context under an Outbox email: revision history, agent reasoning,
/// findings with source attribution, and tappable evidence/sources.
struct ReachOutboxContextSection: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let item: ChatValue
  let path: String
  let navigate: (String) -> Void
  @State private var historyOpen = false
  /// The reasoning parts this device keeps folded (`outbox-folds.ts`); none at first.
  @AppStorage("nessie.comms.outboxFoldsClosed") private var closedFolds = ""

  private func foldOpen(_ name: String) -> Binding<Bool> {
    Binding(
      get: { !closedFolds.split(separator: ",").contains(Substring(name)) },
      set: { open in
        var closed = closedFolds.split(separator: ",").map(String.init).filter { $0 != name }
        if !open { closed.append(name) }
        closedFolds = closed.joined(separator: ",")
      })
  }

  private var status: String { item["status"].text }
  private var agentName: String { item["agent"].label }
  private var hasRewriteNote: Bool {
    item["rewritten"].yes && item["sentBack"] != .null && item["agent"] != .null
      && !item["sentBack"]["note"].text.isEmpty
  }
  private var hasHistory: Bool {
    hasRewriteNote || item["contentVersion"].count > 1
      || ["scheduled", "sending", "sent"].contains(status)
  }
  private var reason: String { item["reason"].text }
  private var findings: [ChatValue] { item["findings"].items }
  private var evidence: [ChatValue] { item["evidence"].items }
  private var hasContext: Bool {
    item["agent"] != .null || !reason.isEmpty || !findings.isEmpty || !evidence.isEmpty
  }
  private var evidenceTitles: [String: String] {
    Dictionary(uniqueKeysWithValues: evidence.compactMap { entry in
      entry.id.isEmpty ? nil : (entry.id, entry.label)
    })
  }
  private var preparedSummary: String {
    let channelKey = "r.channels." + item["channel"].text
    let channel = reachText(channelKey)
    let time = reachDate(item["preparedAt"].text)?.formatted(date: .abbreviated, time: .shortened) ?? ""
    if !agentName.isEmpty && !time.isEmpty {
      return reachText("b.reader.via", ["agent": agentName, "channel": channel, "time": time])
    }
    if !time.isEmpty {
      return reachText("b.followup.prepared", ["channel": channel, "time": time])
    }
    return agentName
  }

  var body: some View {
    if hasHistory || hasContext {
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        if hasHistory {
          NessieDivider()
          NessieDisclosure(
            reachText("b.history.title"),
            detail: "v\(max(1, item["contentVersion"].count))",
            isExpanded: $historyOpen
          ) {
            VStack(alignment: .leading, spacing: NessieSpace.s8) {
              if hasRewriteNote {
                VStack(alignment: .leading, spacing: NessieSpace.s6) {
                  Text(reachText("b.notice.rewritten", ["agent": agentName]))
                    .nessieText(.footnote, .inkMuted)
                  NessieInset {
                    Text(item["sentBack"]["note"].text)
                      .nessieText(.body, .ink)
                      .textSelection(.enabled)
                  }
                }
                .nessiePageMargin()
              }
              ReachVersions(api: api, path: path)
            }
            .padding(.bottom, NessieSpace.s8)
          }
        }
        if hasContext {
          NessieDivider()
          VStack(alignment: .leading, spacing: NessieSpace.s4) {
            NessieSectionHeader(reachText("b.brief.title"))
            if !preparedSummary.isEmpty {
              Text(preparedSummary)
                .nessieText(.footnote, .inkMuted)
                .nessiePageMargin()
            }
          }
          .padding(.top, NessieSpace.s12)
          .padding(.bottom, NessieSpace.s4)
          if !reason.isEmpty {
            let reasonTitle = agentName.isEmpty
              ? reachText("b.brief.title")
              : reachText("b.brief.reasonBy", ["agent": agentName])
            NessieDisclosure(reasonTitle, isExpanded: foldOpen("reason")) {
              HStack(alignment: .top, spacing: NessieSpace.s12) {
                if !agentName.isEmpty {
                  NessieAvatar(name: agentName, size: .sm)
                }
                Text(reason)
                  .nessieText(.body, .ink)
                  .textSelection(.enabled)
                  .frame(maxWidth: .infinity, alignment: .leading)
              }
              .padding(.bottom, NessieSpace.s12)
              .nessiePageMargin()
            }
          }
          if !findings.isEmpty {
            NessieDisclosure(reachText("b.brief.findings"), isExpanded: foldOpen("findings")) {
              VStack(alignment: .leading, spacing: NessieSpace.s8) {
                ForEach(findings, id: \.self) { finding in
                  let text = finding["text"].text
                  if !text.isEmpty {
                    let sourceTitle = evidenceTitles[finding["evidenceId"].text] ?? ""
                    HStack(alignment: .top, spacing: NessieSpace.s8) {
                      NessieIcon(.check, size: .sm, role: .successText)
                        .padding(.top, NessieSpace.s4)
                      VStack(alignment: .leading, spacing: NessieSpace.s2) {
                        Text(text)
                          .nessieText(.body, .ink)
                          .textSelection(.enabled)
                        if !sourceTitle.isEmpty {
                          Text(reachText("b.brief.source", ["title": sourceTitle]))
                            .nessieText(.footnote, .inkMuted)
                        }
                      }
                      .frame(maxWidth: .infinity, alignment: .leading)
                    }
                  }
                }
              }
              .padding(.bottom, NessieSpace.s12)
              .nessiePageMargin()
            }
          }
          if !evidence.isEmpty {
            NessieDisclosure(
              reachText("b.brief.evidence", ["count": "\(evidence.count)"]),
              isExpanded: foldOpen("evidence")
            ) {
              VStack(spacing: NessieSpace.s0) {
                ForEach(evidence, id: \.id) { entry in
                  NessieListRow(
                    entry.label,
                    subtitle: evidenceSubtitle(entry),
                    leading: .icon(evidenceIcon(entry["kind"].text)),
                    accessory: open(entry) == nil ? .none : .chevron,
                    action: open(entry)
                  )
                }
              }
              .padding(.bottom, NessieSpace.s12)
            }
          }
        }
      }
      .padding(.top, NessieSpace.s24)
      .padding(.bottom, NessieSpace.s24)
    }
  }

  private func evidenceIcon(_ kind: String) -> NessieIconName {
    switch kind {
    case "conversation": .conversations
    case "dashboard": .dashboard
    case "document": .fileText
    case "file": .file
    case "record": .contacts
    case "research": .search
    default: .link
    }
  }

  private func evidenceSubtitle(_ entry: ChatValue) -> String {
    let kind = entry["kind"].text
    let kindLabel = kind.isEmpty ? "" : reachText("b.evidence.kinds." + kind)
    let resolvedKind = kindLabel == "b.evidence.kinds." + kind ? "" : kindLabel
    return [resolvedKind, entry["detail"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func open(_ entry: ChatValue) -> (() -> Void)? {
    let href = entry["href"].text
    if href.hasPrefix("/") && !href.hasPrefix("//") { return { navigate(href) } }
    guard let url = URL(string: href), url.scheme == "https" else { return nil }
    return { openURL(url) }
  }
}
