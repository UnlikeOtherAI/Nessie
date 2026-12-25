import NessieUI
import SwiftUI

/// The words of a safeguarding case. A case names the team and the age band, never the member.
enum AdvancedCaseCopy {
  static let path = "/api/v1/identity/safeguarding/cases"
  static let page = "/admin/advanced/safeguarding"
  static let decisions = ["tell_unaccused_supervisor", "referred_to_authorities", "closed_no_action"]
  private static let bands = ["under-6", "6-7", "8-9", "10-12", "13-15", "16-17"]

  static func age(_ item: ChatValue) -> String {
    let band = item["ageBand"].text
    return bands.contains(band) ? adminText("safeguarding.ageBand." + band)
      : adminText("safeguarding.ageBand.unknown")
  }

  static func team(_ item: ChatValue) -> String {
    item["teamName"].text.advancedFilled ?? adminText("safeguarding.case.teamUnknown")
  }

  static func title(_ item: ChatValue) -> String { team(item) + " · " + age(item) }

  static func decision(_ item: ChatValue) -> String {
    let made = item["decision"].text
    return adminText("safeguarding.decision." + (decisions.contains(made) ? made : "closed_no_action"))
  }
}

/// The cases waiting for a reviewer and the ones already decided. Only safeguarding reviewers read them.
struct AdvancedSafeguardingScreen: View {
  let session: AdminSession
  @State private var version = 0
  @State private var status = "open"
  @State private var waiting = 0

  private var reviewer: Bool { session.viewer.superAdmin && session.viewer.safeguardingReviewer }

  var body: some View {
    AdminScreen(
      title: adminText("safeguarding.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      if reviewer { queue } else { NessieEmptyState(adminText("safeguarding.refused")) }
    }
    .onAppear { version += 1 }
  }

  private var queue: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieTabStrip(selection: $status, tabs: [
        NessieTab("open", adminText("safeguarding.open"), count: waiting > 0 ? waiting : nil),
        NessieTab("decided", adminText("safeguarding.decided"))
      ])
      AdvancedNotice(adminText("safeguarding.intro"))
      AdvancedRead(
        key: status, version: version, failure: adminText("safeguarding.loadFailed"),
        load: { try await session.get(AdvancedCaseCopy.path + "?status=" + status) },
        content: { found in cases(found) })
    }
    .task(id: version) {
      let open = try? await session.get(AdvancedCaseCopy.path + "?status=open")
      if let open { waiting = open["items"].items.count }
    }
  }

  @ViewBuilder private func cases(_ found: ChatValue) -> some View {
    let rows = found["items"].items
    let unchecked = Int(found["uncheckedRuns"].advancedNumber ?? 0)
    if status == "open", unchecked > 0 {
      AdvancedNotice(AdvancedCopy.adminCount("safeguarding.unchecked", unchecked), tone: .warning)
    }
    if rows.isEmpty {
      NessieEmptyState(
        status == "open" ? adminText("safeguarding.emptyOpen") : adminText("safeguarding.emptyDecided"))
    } else {
      AdvancedPages(rows, id: \.id) { row($0) }
    }
  }

  private func row(_ item: ChatValue) -> some View {
    let opened = adminText("safeguarding.row.opened", ["when": AdvancedCopy.dateTime(item["openedAt"].text)])
    let decided = item["decision"].text.isEmpty ? "" : AdvancedCaseCopy.decision(item)
    return NessieListRow(
      AdvancedCaseCopy.title(item),
      subtitle: [decided, opened, item["reason"].text].filter { !$0.isEmpty }.joined(separator: " · "),
      accessory: item["status"].text == "open"
        ? .pill(adminText("safeguarding.row.waiting"), tone: .warning)
        : .pill(adminText("safeguarding.decided"), tone: .neutral),
      subtitleLines: 5
    ) { session.open(AdvancedCaseCopy.page + "/" + advancedSegment(item.id)) }
  }
}

/// One case. The conversation is asked for only once the case itself has been allowed.
struct AdvancedSafeguardingCase: View {
  let session: AdminSession
  let id: String
  @State private var version = 0
  /// The case as the decision left it, so it is not read, and noted as read, again.
  @State private var decided: ChatValue?

  private var reviewer: Bool { session.viewer.superAdmin && session.viewer.safeguardingReviewer }

  var body: some View {
    AdminScreen(
      title: decided.map(AdvancedCaseCopy.title) ?? adminText("safeguarding.case.title"),
      path: session.route.path,
      onRefresh: {
        decided = nil
        version += 1
      }
    ) {
      if reviewer {
        AdvancedRead(
          key: id, version: version, failure: adminText("safeguarding.case.loadFailed"),
          load: { try await session.get(AdvancedCaseCopy.path + "/" + advancedSegment(id)) },
          content: { found in review(decided ?? found) })
      } else {
        NessieEmptyState(adminText("safeguarding.refused"))
      }
    }
    .privacySensitive()
    .secretOnScreen(reviewer)
  }

  @ViewBuilder private func review(_ item: ChatValue) -> some View {
    let open = item["status"].text == "open"
    let again = Int(item["laterJudgements"].advancedNumber ?? 0)
    NessieSection {
      NessieListRow(
        open ? adminText("safeguarding.row.waiting") : AdvancedCaseCopy.decision(item),
        subtitle: again > 0 ? AdvancedCopy.adminCount("safeguarding.case.laterJudgements", again) : nil,
        titleLines: 4)
      NessieValueRow(adminText("safeguarding.case.team"), value: AdvancedCaseCopy.team(item))
      NessieValueRow(adminText("safeguarding.case.ageBand"), value: AdvancedCaseCopy.age(item))
      NessieValueRow(
        adminText("safeguarding.case.opened"), value: AdvancedCopy.dateTime(item["openedAt"].text))
      NessieValueRow(
        adminText("safeguarding.case.conversationState"),
        value: item["withheld"].yes ? adminText("safeguarding.case.withheld")
          : adminText("safeguarding.case.released"))
    }
    NessieSectionHeader(adminText("safeguarding.case.reasonLabel"))
    AdvancedText(item["reason"].text, style: .body, role: .ink)
    NessieSectionHeader(adminText("safeguarding.conversation.title"))
    AdvancedCaseConversation(session: session, id: id)
    NessieSectionHeader(adminText("safeguarding.decide.title"))
    if open {
      AdvancedCaseDecision(session: session, id: id) { decided = $0 }
    } else {
      NessieSection {
        NessieListRow(
          AdvancedCaseCopy.decision(item), subtitle: item["decisionNote"].text.advancedFilled,
          meta: AdvancedCopy.dateTime(item["decidedAt"].text).advancedFilled, titleLines: 4, subtitleLines: 200)
      }
    }
    history(item["events"].items)
  }

  @ViewBuilder private func history(_ events: [ChatValue]) -> some View {
    NessieSectionHeader(adminText("safeguarding.history.title"))
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(events.enumerated()), id: \.offset) { index, event in
        NessieTimelineItem(
          happened(event), meta: AdvancedCopy.dateTime(event["createdAt"].text), isLast: index == events.count - 1
        ) {
          if let note = event["note"].text.advancedFilled { Text(note).nessieText(.label, .inkMuted) }
        }
      }
    }
    .nessiePageMargin()
  }

  private func happened(_ event: ChatValue) -> String {
    let who = event["actorUserId"].text.isEmpty ? adminText("safeguarding.history.platform")
      : event["actorIsYou"].yes ? adminText("safeguarding.history.you")
      : adminText("safeguarding.history.anotherReviewer")
    return adminText("safeguarding.history." + event["action"].text, ["who": who])
  }
}

/// What was said, word for word. Speakers are roles, not people, and nothing here can be copied.
private struct AdvancedCaseConversation: View {
  let session: AdminSession
  let id: String

  var body: some View {
    AdvancedRead(
      key: id, failure: adminText("safeguarding.loadFailed"),
      load: { try await session.get(AdvancedCaseCopy.path + "/" + advancedSegment(id) + "/conversation") },
      content: { found in
        let messages = found["items"].items
        if found["truncated"].yes { AdvancedNotice(adminText("safeguarding.conversation.truncated")) }
        if messages.isEmpty {
          NessieEmptyState(adminText("safeguarding.conversation.empty"))
        } else {
          AdvancedPages(Array(messages.enumerated()), id: { String($0.offset) }) { message($0.element) }
        }
      })
  }

  private func message(_ message: ChatValue) -> some View {
    let removed = message["deleted"].yes ? adminText("safeguarding.conversation.removed") : ""
    return NessieListRow(
      speaker(message["speaker"]), subtitle: message["content"].text,
      meta: [AdvancedCopy.dateTime(message["createdAt"].text), removed].filter { !$0.isEmpty }
        .joined(separator: " · "),
      subtitleLines: 2_000)
  }

  private func speaker(_ speaker: ChatValue) -> String {
    switch speaker["kind"].text {
    case "agent": return speaker["name"].text.advancedFilled ?? adminText("safeguarding.conversation.agent")
    case "member": return adminText("safeguarding.conversation.member")
    default: return adminText("safeguarding.conversation.otherPerson")
    }
  }
}

/// Records what a reviewer did. It is kept with their name and cannot be changed afterwards.
private struct AdvancedCaseDecision: View {
  let session: AdminSession
  let id: String
  let recorded: (ChatValue) -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var decision = ""
  @State private var note = ""
  @State private var conversation = "keep_withheld"
  @State private var tried = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedNotice(adminText("safeguarding.decide.intro"))
      AdvancedChoice(
        label: adminText("safeguarding.decide.decisionLabel"), selection: $decision,
        options: [NessieOption("", adminText("safeguarding.decide.chooseDecision"))]
          + AdvancedCaseCopy.decisions.map { NessieOption($0, adminText("safeguarding.decision." + $0)) },
        required: true)
      if !decision.isEmpty {
        AdvancedText(adminText("safeguarding.decisionHelp." + decision))
      } else if tried {
        AdvancedNotice(adminText("safeguarding.decide.chooseDecision"), tone: .warning)
      }
      AdvancedLongInput(
        label: adminText("safeguarding.decide.noteLabel"),
        text: Binding(get: { note }, set: { note = String($0.prefix(4_000)) }), required: true,
        help: adminText("safeguarding.decide.noteHelp"),
        error: tried && note.advancedTrimmed.isEmpty ? adminText("safeguarding.decide.noteRequired") : nil,
        lines: 4)
      AdvancedChoice(
        label: adminText("safeguarding.decide.conversationLabel"), selection: $conversation,
        options: [
          NessieOption("keep_withheld", adminText("safeguarding.decide.keepWithheld")),
          NessieOption("release", adminText("safeguarding.decide.release"))
        ])
      if conversation == "release" {
        AdvancedNotice(adminText("safeguarding.decide.releaseHelp"), tone: .warning)
      } else {
        AdvancedText(adminText("safeguarding.decide.keepWithheldHelp"))
      }
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("safeguarding.decide.submit"), variant: .primary, loading: actions.busy != nil, action: submit)
    }
    .disabled(actions.busy != nil)
  }

  private func submit() {
    tried = true
    guard !decision.isEmpty, !note.advancedTrimmed.isEmpty else { return }
    let body = ["decision": decision, "note": note.advancedTrimmed, "conversation": conversation]
    actions.run("decide", saying: adminText("safeguarding.decide.failed"), exactly: true) {
      let path = AdvancedCaseCopy.path + "/" + advancedSegment(id) + "/decision"
      recorded(try await session.post(path, body))
    }
  }
}
