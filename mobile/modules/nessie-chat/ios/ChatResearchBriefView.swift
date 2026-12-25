import NessieUI
import SwiftUI
import UIKit

/// Native DeepWater research brief planner and launched run monitor.
@MainActor struct ChatResearchBriefView: View {
  private enum BriefTab: String, CaseIterable {
    case conversation
    case settings
  }

  enum SettingEdit: Equatable, Codable {
    case string(String)
    case languages([String])
    case release

    var jsonValue: Any {
      switch self {
      case .string(let value): return value
      case .languages(let values): return values
      case .release: return NSNull()
      }
    }
  }

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let runID: String
  let navigate: (String) -> Void
  let close: () -> Void
  var signOut: (() -> Void)?
  @Environment(\.researchSignOut) private var environmentSignOut

  private struct Replacement: Identifiable {
    let id = UUID()
    var topic = ""
    var freshFor = ""
  }

  @State private var admin = false
  @State private var draftRestored = false
  @State private var sentEdits = ResearchBriefDraft()
  @State private var changed: [String] = []
  @State private var replacement: Replacement?

  @State private var planChoices = ResearchPlanChoices()
  @State private var brief: ChatValue = .null
  @State private var legacyRunOnly = false
  @State private var loading = true
  @State private var loadProblem: String?
  @State private var loadStatus: Int?
  @State private var selectedTab = BriefTab.conversation

  @State private var replyText = ""
  @State private var lastSentReply: String?
  @State private var editedPillars: [String]?
  @State private var editedSettings: [String: SettingEdit] = [:]
  @State private var publish = false
  @State private var outputTier = "full"

  @State private var sendingReply = false
  @State private var startingRun = false
  @State private var cancelling = false
  @State private var confirmingCancel = false
  @State private var retryingDelivery = false
  @State private var copyingMarkdown = false
  @State private var copiedMarkdown = false
  @State private var downloading = false
  @State private var actionProblem: String?

  @State private var replyActionID = UUID().uuidString
  @State private var startActionID = UUID().uuidString
  @State private var cancelActionID = UUID().uuidString
  @State private var deliverActionID = UUID().uuidString
  @State private var pollEpoch = 0

  @State private var advancedExpanded = false
  @State private var analysisExpanded = false
  @State private var sharedFile: CompanionFile?
  @State private var lastSharedFile: CompanionFile?

  /// What Send again sends (`sendAgainMessage`): the reply sent from here, or the topic while nobody has answered.
  private var unanswered: String {
    if let lastSentReply, !lastSentReply.isEmpty { return lastSentReply }
    let answered = brief["messages"].items.contains { ["person", "agent"].contains($0["author"]["kind"].text) }
    return answered ? "" : brief["topic"].text
  }

  private var basePath: String { CompanionPlans.researchRuns + runID }
  private var status: String { brief["status"].text }
  private var isDrafting: Bool { status == "drafting" }
  private var isFinished: Bool { ["completed", "failed", "cancelled"].contains(status) }
  private var viewer: ChatValue { brief["viewer"] }
  /// A withdrawn permission cannot be repaired here: the way on is a new research.
  private var withdrawn: Bool {
    brief["delivery"]["state"].text == "blocked"
      && brief["delivery"]["blockedReason"].text == "requester_identity_changed"
  }
  private var canEdit: Bool {
    !legacyRunOnly && isDrafting && viewer["canEdit"].yes && !withdrawn && !cancelling && !hasPendingCancel
  }
  private var canStart: Bool { !legacyRunOnly && isDrafting && viewer["canStart"].yes && !withdrawn }
  private var isRequester: Bool { brief["requestedByUserId"].text == api.userID }
  private var draft: ResearchBriefDraft {
    ResearchBriefDraft(reply: replyText, lastReply: lastSentReply, pillars: editedPillars, settings: editedSettings)
  }
  private var draftStore: ResearchDraftStore<ResearchBriefDraft> {
    ResearchDraftStore(api: api, name: "brief/" + runID)
  }
  private var canCancel: Bool { viewer["canCancel"].yes && !isFinished }
  private var isReplying: Bool { isDrafting && brief["plannerTurn"]["status"].text == "replying" }
  private var hasPendingCancel: Bool { brief["pendingAction"]["kind"].text == "cancel" }
  private var hasPendingAction: Bool { brief["pendingAction"] != .null }
  private var plannerName: String {
    let name = brief["planner"]["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    return name.isEmpty ? "DeepWater" : name
  }
  private var titleText: String {
    let title = brief["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !title.isEmpty { return title }
    let topic = brief["topic"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    return topic.isEmpty ? L("DeepWater research") : topic
  }

  private var effectivePillars: [String] {
    editedPillars ?? brief["pillars"].items.map(\.text)
  }

  private var cleanedPillars: [String] {
    effectivePillars.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
  }

  private var pillarsProblem: String? {
    if editedPillars == nil && brief["pillars"].items.isEmpty { return nil }
    let cleaned = cleanedPillars
    if cleaned.isEmpty { return L("Add at least one pillar.") }
    if cleaned.count > 60 { return L("A brief can have at most 60 pillars.") }
    if cleaned.contains(where: { $0.count > 400 }) { return L("Keep each pillar under 400 characters.") }
    return nil
  }

  private var needsSignIn: Bool {
    isDrafting && brief["origin"]["kind"].text == "person" && brief["requestedByUserId"].text == api.userID
      && brief["pendingAction"]["error"]["code"].text == "identity_required"
  }

  private var planComparison: some View {
    ResearchPlanComparison(
      brief: brief, choices: $planChoices, pillars: $editedPillars, settings: $editedSettings, facts: planFacts)
  }

  /// The settings a plan would run with, in the words the settings pickers use.
  private func planFacts(_ plan: ResearchPlanSnapshot) -> [ResearchPlanFact] {
    func value(_ key: String) -> String {
      if case .string(let edited) = plan.settings[key] { return edited }
      return brief["settings"][key].text
    }
    var languages = brief["settings"]["languages"].items.map(\.text)
    if case .languages(let edited) = plan.settings["languages"] { languages = edited }
    let detail = value("reportLength") == "dissertation" ? "dissertation" : value("chapterDepth")
    var named = ["en"]
    for code in languages where !named.contains(code) { named.append(code) }
    return [
      ResearchPlanFact(id: "recency", name: L("Sources from"), value: recencyLabel(value("recency"))),
      ResearchPlanFact(
        id: "languages", name: L("Source languages"),
        value: named.map(localizedLanguageName).joined(separator: ", ")),
      ResearchPlanFact(id: "chapterDepth", name: L("Report detail"), value: chapterDepthLabel(detail)),
      ResearchPlanFact(id: "depth", name: L("How thorough"), value: depthLabel(value("depth"))),
      ResearchPlanFact(
        id: "searchQuality", name: L("Source search"), value: searchQualityLabel(value("searchQuality"))),
      ResearchPlanFact(id: "writingStyle", name: L("Writing style"), value: writingStyleLabel(value("writingStyle"))),
      ResearchPlanFact(
        id: "outputLanguage", name: L("Report language"),
        value: localizedLanguageName(value("outputLanguage")))
    ]
  }

  private var shouldPoll: Bool {
    guard brief != .null else { return false }
    if ["starting", "running"].contains(status) { return true }
    if isDrafting && (isReplying || hasPendingAction) { return true }
    return false
  }

  private var startBlockedReason: String? {
    if hasPendingAction { return L("Wait for your last change to go through.") }
    if isReplying { return String(format: L("You can start once %@ has replied."), plannerName) }
    if brief["revision"] == .null { return String(format: L("You can start once %@ has answered."), plannerName) }
    if cleanedPillars.isEmpty { return L("Add at least one pillar before you start the research.") }
    if let problem = pillarsProblem { return problem }
    return nil
  }

  var body: some View {
    NavigationStack {
      Group {
        if brief == .null && loading {
          VStack(spacing: 12) {
            ProgressView().tint(palette.link)
            Text(L("Loading research…")).font(.subheadline).foregroundStyle(palette.textMuted)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.surface)
        } else if brief == .null {
          VStack(alignment: .leading, spacing: 12) {
            Text(loadStatus == 403 || loadStatus == 404
              ? L("This research isn’t available to you. It may belong to a conversation you can’t see.")
              : (loadProblem ?? L("Couldn’t load this research.")))
              .font(.subheadline).foregroundStyle(palette.textMuted)
            Button(L("Try again")) { pollEpoch += 1 }
              .buttonStyle(.bordered)
          }
          .padding(16)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .background(palette.surface)
        } else {
          VStack(spacing: 0) {
            headerBar
            if isDrafting && !legacyRunOnly {
              Picker("", selection: $selectedTab) {
                Text(L("Conversation")).tag(BriefTab.conversation)
                Text(L("Pillars & settings")).tag(BriefTab.settings)
              }
              .pickerStyle(.segmented)
              .padding(.horizontal, 16)
              .padding(.vertical, 8)
            }
            ScrollView {
              VStack(alignment: .leading, spacing: 14) {
                if legacyRunOnly {
                  Text(L("This research was started before research briefs, so it has no brief to show."))
                    .font(.footnote).foregroundStyle(palette.textMuted)
                  runOutcomeSection
                } else if isDrafting {
                  draftingNotices
                  if selectedTab == .conversation {
                    conversationSection
                  } else {
                    if canEdit { planComparison }
                    pillarsSection
                    settingsSection
                    analysisSection
                  }
                } else {
                  runOutcomeSection
                  if !brief["pillars"].items.isEmpty {
                    pillarsSection
                  }
                  if brief["settings"] != .null {
                    settingsSection
                  }
                }
              }
              .padding(16)
            }
          }
          .background(palette.surface)
          .safeAreaInset(edge: .bottom, spacing: 0) {
            if isDrafting || canCancel {
              bottomActionBar
            }
          }
        }
      }
      .navigationTitle(L("Research with DeepWater"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Close"), action: close)
        }
      }
    }
    .tint(palette.link)
    .onChange(of: draft) { _, next in if draftRestored { draftStore.save(next) } }
    .onChange(of: brief) { previous, next in rebase(from: previous, to: next) }
    .task {
      restoreDraft()
      let person = try? await api.get("/api/auth/me")
      admin = person?["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) } ?? false
    }
    .sheet(item: $replacement, onDismiss: { pollEpoch += 1 }, content: { asked in
      ChatResearchNewSheet(
        api: api, origin: ResearchOrigin(brief["origin"]), topic: asked.topic, freshFor: asked.freshFor,
        navigate: { target in
          replacement = nil
          navigate(target)
        },
        close: { replacement = nil }, signOut: signOut ?? environmentSignOut
      )
      .environmentObject(palette)
    })
    .task(id: runID + "/" + String(pollEpoch)) {
      await pollLoop()
    }
    .sheet(item: $sharedFile, onDismiss: {
      lastSharedFile?.remove()
      lastSharedFile = nil
    }) { file in
      CompanionShareSheet(url: file.url)
    }
  }

  @ViewBuilder private var draftingNotices: some View {
    if withdrawn && isRequester {
      NessieNotice(
        L("Start a new research brief to continue. The permission for this one is no longer valid."), tone: .warning
      ) {
        NessieButton(L("New research"), variant: .primary) { replacement = Replacement(freshFor: runID) }
      }
    }
    if !changed.isEmpty {
      NessieNotice(
        String(
          format: L("""
            While you were editing, DeepWater changed %@. Your changes are kept on top — check them before \
            you send.
            """),
          changed.joined(separator: ", "))
      ) {
        NessieButton(L("OK"), variant: .secondary) { changed = [] }
      }
    }
    if needsSignIn && !withdrawn {
      ResearchSignInNotice(
        canRetry: viewer["canRetryDelivery"].yes, retrying: retryingDelivery,
        signOut: signOut ?? environmentSignOut, retry: { Task { await retryDelivery() } })
    }
  }

  private func restoreDraft() {
    guard !draftRestored else { return }
    if let saved = draftStore.read() {
      if replyText.isEmpty { replyText = saved.reply }
      lastSentReply = lastSentReply ?? saved.lastReply
      if editedPillars == nil && editedSettings.isEmpty {
        (editedPillars, editedSettings) = (saved.pillars, saved.settings)
      }
    }
    draftRestored = true
  }

  private func rebase(from previous: ChatValue, to next: ChatValue) {
    guard previous["revision"] != next["revision"], editedPillars != nil || !editedSettings.isEmpty else { return }
    if previous != .null {
      changed = ResearchRebase.changed(
        from: previous, to: next, sentPillars: sentEdits.pillars, sentSettings: sentEdits.settings)
    }
    ResearchRebase.keep(next, pillars: &editedPillars, settings: &editedSettings)
  }

  // MARK: - Header

  private var headerBar: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .top, spacing: 8) {
        Text(titleText)
          .font(.headline).foregroundStyle(palette.text)
          .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 8)
        statusBadge
      }
      let trimmedTopic = brief["topic"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      let trimmedTitle = brief["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmedTitle.isEmpty && !trimmedTopic.isEmpty && trimmedTitle != trimmedTopic {
        Text(trimmedTopic)
          .font(.caption).foregroundStyle(palette.textMuted)
          .lineLimit(3)
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 12)
    .padding(.bottom, 8)
    .background(palette.surface)
  }

  private var statusBadge: some View {
    let info = statusAppearance(status)
    return Text(info.label)
      .font(.caption.weight(.semibold))
      .foregroundStyle(info.foreground)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(info.background, in: Capsule())
  }

  private func statusAppearance(_ value: String) -> (label: String, foreground: Color, background: Color) {
    switch value {
    case "drafting": return (L("Agreeing the brief"), palette.contentAccent, palette.selection)
    case "starting": return (L("Starting"), palette.contentAccent, palette.selection)
    case "running": return (L("Researching"), palette.contentAccent, palette.selection)
    case "completed": return (L("Finished"), palette.contentAccent, palette.selection)
    case "failed": return (L("Didn’t finish"), palette.danger, palette.controlSurface)
    case "cancelled": return (L("Cancelled"), palette.textMuted, palette.controlSurface)
    default: return (L("DeepWater research"), palette.textMuted, palette.controlSurface)
    }
  }

  // MARK: - Conversation Tab

  @ViewBuilder private var conversationSection: some View {
    let messages = brief["messages"].items
    if brief["origin"]["kind"].text == "agent" && isDrafting {
      Text(L("An agent is agreeing this brief with DeepWater. It will ask in the conversation if it needs anything from you."))
        .font(.footnote).foregroundStyle(palette.textMuted)
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
    }

    if isDrafting && messages.isEmpty && !isReplying {
      Text(String(format: L("%@ will reply here with questions and a first draft of the brief."), plannerName))
        .font(.subheadline).foregroundStyle(palette.textMuted)
    }

    ForEach(Array(messages.enumerated()), id: \.offset) { _, msg in
      messageRow(msg)
    }

    if isReplying {
      HStack(spacing: 8) {
        ProgressView().tint(palette.link)
        Text(String(format: L("%@ is replying…"), plannerName))
          .font(.subheadline).foregroundStyle(palette.textMuted)
        if let since = chatDate(brief["plannerTurn"]["since"].text) { ResearchElapsed(since: since) }
      }
      .padding(.vertical, 4)
    }

    if brief["plannerTurn"]["status"].text == "failed" {
      VStack(alignment: .leading, spacing: 8) {
        Text(L("DeepWater’s research planner couldn’t answer."))
          .font(.subheadline).foregroundStyle(palette.danger)
        if brief["plannerTurn"]["retryable"].yes, canEdit, !unanswered.isEmpty {
          Button(L("Send again")) {
            Task { await sendReply(text: unanswered) }
          }
          .buttonStyle(.bordered)
          .disabled(sendingReply || isReplying)
        } else if brief["plannerTurn"]["retryable"].yes, canEdit {
          Text(L("Write your reply again below to send it."))
            .font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
    }

    if brief["pendingAction"]["kind"].text != "cancel",
      !brief["pendingAction"]["error"]["code"].text.isEmpty {
      Text(pendingActionErrorText(brief["pendingAction"]["error"]["code"].text))
        .font(.subheadline).foregroundStyle(palette.danger)
    }

    openQuestionsSection

    if canEdit {
      replyComposerSection
    }
  }

  @ViewBuilder private func messageRow(_ msg: ChatValue) -> some View {
    let author = msg["author"]
    let kind = author["kind"].text
    if kind == "event" {
      Text(msg["content"].text)
        .font(.caption.italic())
        .foregroundStyle(palette.textMuted)
        .frame(maxWidth: .infinity, alignment: .center)
        .padding(.vertical, 4)
    } else {
      VStack(alignment: .leading, spacing: 4) {
        Text(authorDisplayName(author))
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.textMuted)
        if kind == "person" {
          Text(msg["content"].text)
            .font(.subheadline)
            .foregroundStyle(palette.text)
            .fixedSize(horizontal: false, vertical: true)
        } else {
          ChatMarkdown(text: msg["content"].text)
        }
      }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
    }
  }

  private func authorDisplayName(_ author: ChatValue) -> String {
    switch author["kind"].text {
    case "planner":
      return plannerName
    case "person":
      let userId = author["userId"].text
      if userId == api.userID { return L("You") }
      let match = api.preparedDirectory?.mentions.identities[userId]
      let label = match?.label.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return label.isEmpty ? L("Member") : label
    case "agent":
      let agentId = author["agentId"].text
      let match = api.preparedDirectory?.agents.first { $0.id == agentId }
      let label = match?.label.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return label.isEmpty ? L("Agent") : label
    default:
      return plannerName
    }
  }

  @ViewBuilder private var openQuestionsSection: some View {
    let questions = brief["openQuestions"].items
    if !questions.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        Text(L("Questions from the planner"))
          .font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
        ForEach(Array(questions.enumerated()), id: \.offset) { _, entry in
          let question = entry["question"].text
          let why = entry["why"].text.trimmingCharacters(in: .whitespacesAndNewlines)
          let suggestions = entry["suggestedAnswers"].items.map(\.text).filter { !$0.isEmpty }
          VStack(alignment: .leading, spacing: 6) {
            Text(question)
              .font(.subheadline.weight(.medium)).foregroundStyle(palette.text)
            if !why.isEmpty {
              Text(why)
                .font(.caption).foregroundStyle(palette.textMuted)
            }
            if !suggestions.isEmpty {
              VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(suggestions.enumerated()), id: \.offset) { _, answer in
                  Button {
                    Task { await sendReply(text: question + "\n" + answer) }
                  } label: {
                    Text(answer)
                      .font(.subheadline)
                      .multilineTextAlignment(.leading)
                      .frame(maxWidth: .infinity, alignment: .leading)
                  }
                  .buttonStyle(.bordered)
                  .disabled(!canEdit || isReplying || sendingReply)
                }
              }
            }
          }
          .padding(.leading, 10)
          .overlay(alignment: .leading) {
            Rectangle().fill(palette.divider).frame(width: 2)
          }
        }
      }
    }
  }

  @ViewBuilder private var replyComposerSection: some View {
    let replyReady = canEdit && !isReplying && !sendingReply
    let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
    let validReply = !trimmed.isEmpty && trimmed.count <= 20_000
    VStack(alignment: .leading, spacing: 8) {
      Text(String(format: L("Reply to %@"), plannerName))
        .font(.subheadline.weight(.medium)).foregroundStyle(palette.text)
      TextEditor(text: $replyText)
        .frame(minHeight: 88)
        .scrollContentBackground(.hidden)
        .padding(8)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
        .foregroundStyle(palette.text)
      if replyText.isEmpty {
        Text(L("Answer the questions, or say what to change."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
      if editedPillars != nil || !editedSettings.isEmpty {
        Text(L("Your pillar and setting edits will be included with this reply."))
          .font(.caption).foregroundStyle(palette.contentAccent)
      }
      if let actionProblem {
        Text(actionProblem).font(.caption).foregroundStyle(palette.danger)
      }
      HStack(spacing: 10) {
        Button(L("Suggest a different approach")) {
          Task { await sendReply(text: L("Suggest a different approach")) }
        }
        .buttonStyle(.bordered)
        .disabled(!replyReady)
        Spacer()
        Button(sendingReply ? L("Sending…") : L("Send")) {
          Task { await sendReply(text: replyText) }
        }
        .buttonStyle(.borderedProminent)
        .disabled(!replyReady || !validReply)
      }
      if isReplying {
        Text(String(format: L("You can send this once %@ has replied."), plannerName))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    .padding(.top, 4)
  }

  // MARK: - Pillars Section

  @ViewBuilder private var pillarsSection: some View {
    let list = effectivePillars
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(L("Pillars")).font(.headline).foregroundStyle(palette.text)
        Spacer()
        if editedPillars != nil && canEdit {
          Button(L("Undo")) { editedPillars = nil }
            .font(.caption.weight(.medium))
        }
      }
      Text(L("Each pillar becomes a chapter.")).font(.caption).foregroundStyle(palette.textMuted)
      if let problem = pillarsProblem, editedPillars != nil {
        Text(problem).font(.caption).foregroundStyle(palette.danger)
      }
      if list.isEmpty && !canEdit {
        Text(L("No pillars yet.")).font(.subheadline).foregroundStyle(palette.textMuted)
      } else if canEdit {
        ForEach(Array(list.enumerated()), id: \.offset) { index, _ in
          HStack(spacing: 6) {
            TextField(
              String(format: L("Pillar %lld"), Int64(index + 1)),
              text: Binding(
                get: { effectivePillars.indices.contains(index) ? effectivePillars[index] : "" },
                set: { nextValue in
                  var updated = effectivePillars
                  guard updated.indices.contains(index) else { return }
                  updated[index] = nextValue
                  editedPillars = updated
                }
              )
            )
            .textFieldStyle(.roundedBorder)
            Button {
              var updated = effectivePillars
              guard index > 0, updated.indices.contains(index) else { return }
              updated.swapAt(index, index - 1)
              editedPillars = updated
            } label: {
              Image(systemName: "arrow.up")
            }
            .disabled(index == 0)
            .accessibilityLabel(String(format: L("Move pillar %lld up"), Int64(index + 1)))
            Button {
              var updated = effectivePillars
              guard index + 1 < updated.count else { return }
              updated.swapAt(index, index + 1)
              editedPillars = updated
            } label: {
              Image(systemName: "arrow.down")
            }
            .disabled(index >= list.count - 1)
            .accessibilityLabel(String(format: L("Move pillar %lld down"), Int64(index + 1)))
            Button(role: .destructive) {
              var updated = effectivePillars
              guard updated.indices.contains(index) else { return }
              updated.remove(at: index)
              editedPillars = updated
            } label: {
              Image(systemName: "trash")
            }
            .accessibilityLabel(String(format: L("Remove pillar %lld"), Int64(index + 1)))
          }
        }
        Button(L("Add pillar")) {
          var updated = effectivePillars
          updated.append("")
          editedPillars = updated
        }
        .buttonStyle(.bordered)
        .disabled(list.count >= 60)
      } else {
        ForEach(Array(list.enumerated()), id: \.offset) { index, pillar in
          HStack(alignment: .top, spacing: 6) {
            Text(String(index + 1) + ".")
              .font(.subheadline).foregroundStyle(palette.textMuted)
            Text(pillar).font(.subheadline).foregroundStyle(palette.text)
          }
        }
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
  }

  // MARK: - Settings Section

  @ViewBuilder private var settingsSection: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(L("Settings")).font(.headline).foregroundStyle(palette.text)
      if !lockedSettingsSet.isEmpty {
        Text(L("The planner may change your choices and will explain why."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }

      settingHeader(label: L("How thorough"), keys: ["depth"])
      let currentDepth = effectiveString("depth", defaultValue: "standard")
      if canEdit {
        Picker(L("How thorough"), selection: Binding(
          get: { currentDepth },
          set: { updateSetting("depth", .string($0)) }
        )) {
          ForEach(Self.depthOptions, id: \.self) { option in
            Text(depthLabel(option)).tag(option)
          }
        }
        .pickerStyle(.menu)
      } else {
        Text(depthLabel(currentDepth)).font(.subheadline).foregroundStyle(palette.text)
      }
      Text(depthDescription(currentDepth)).font(.caption).foregroundStyle(palette.textMuted)
      releaseControlIfNeeded(keys: ["depth"])

      Divider().background(palette.divider)

      settingHeader(label: L("Report detail"), keys: ["chapterDepth", "reportLength"])
      let detailValue = currentReportDetail
      if canEdit {
        Picker(L("Report detail"), selection: Binding(
          get: { detailValue },
          set: { updateReportDetail($0) }
        )) {
          ForEach(Self.reportDetailOptions, id: \.self) { option in
            Text(chapterDepthLabel(option)).tag(option)
          }
        }
        .pickerStyle(.menu)
      } else {
        Text(chapterDepthLabel(detailValue)).font(.subheadline).foregroundStyle(palette.text)
      }
      Text(detailValue == "dissertation"
        ? L("Dissertation uses extended composition and evidence review. It can take longer; length depends on the question and evidence.")
        : L("Controls the detail in each chapter, not how much research is done."))
        .font(.caption).foregroundStyle(palette.textMuted)
      releaseControlIfNeeded(keys: ["chapterDepth", "reportLength"])

      Divider().background(palette.divider)

      settingHeader(label: L("Report language"), keys: ["outputLanguage"])
      let currentOutputLanguage = effectiveString("outputLanguage", defaultValue: "en")
      if canEdit {
        Picker(L("Report language"), selection: Binding(
          get: { currentOutputLanguage },
          set: { updateSetting("outputLanguage", .string($0)) }
        )) {
          ForEach(Self.outputLanguageCodes, id: \.self) { code in
            Text(localizedLanguageName(code)).tag(code)
          }
        }
        .pickerStyle(.menu)
      } else {
        Text(localizedLanguageName(currentOutputLanguage)).font(.subheadline).foregroundStyle(palette.text)
      }
      releaseControlIfNeeded(keys: ["outputLanguage"])

      DisclosureGroup(L("Advanced settings"), isExpanded: $advancedExpanded) {
        VStack(alignment: .leading, spacing: 12) {
          settingHeader(label: L("Source languages"), keys: ["languages"])
          let chosenLanguages = effectiveLanguages
          if chosenLanguages.isEmpty {
            Text(L("English only")).font(.subheadline).foregroundStyle(palette.textMuted)
          } else {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 6) {
                ForEach(chosenLanguages, id: \.self) { code in
                  if canEdit {
                    Button {
                      updateSetting("languages", .languages(chosenLanguages.filter { $0 != code }))
                    } label: {
                      Label(localizedLanguageName(code), systemImage: "xmark.circle.fill")
                        .font(.caption)
                    }
                    .buttonStyle(.bordered)
                  } else {
                    Text(localizedLanguageName(code))
                      .font(.caption)
                      .padding(.horizontal, 8)
                      .padding(.vertical, 4)
                      .background(palette.surface, in: Capsule())
                  }
                }
              }
            }
          }
          if canEdit {
            let available = Self.sourceLanguageCodes.filter { !chosenLanguages.contains($0) }
              .sorted { localizedLanguageName($0).localizedCaseInsensitiveCompare(localizedLanguageName($1)) == .orderedAscending }
            Menu(L("Add a language…")) {
              ForEach(available, id: \.self) { code in
                Button(localizedLanguageName(code)) {
                  updateSetting("languages", .languages(chosenLanguages + [code]))
                }
              }
            }
            .disabled(available.isEmpty)
          }
          Text(L("English sources are always searched. Add other languages to search in as well. This does not change the report language."))
            .font(.caption).foregroundStyle(palette.textMuted)
          releaseControlIfNeeded(keys: ["languages"])

          Divider().background(palette.divider)

          settingHeader(label: L("Source search"), keys: ["searchQuality"])
          stringSettingPicker(key: "searchQuality", options: Self.searchQualityOptions,
            defaultValue: "standard", labelFor: searchQualityLabel)
          releaseControlIfNeeded(keys: ["searchQuality"])

          Divider().background(palette.divider)

          settingHeader(label: L("Sources from"), keys: ["recency"])
          stringSettingPicker(key: "recency", options: Self.recencyOptions,
            defaultValue: "any", labelFor: recencyLabel)
          releaseControlIfNeeded(keys: ["recency"])

          Divider().background(palette.divider)

          settingHeader(label: L("Writing style"), keys: ["writingStyle"])
          stringSettingPicker(key: "writingStyle", options: Self.writingStyleOptions,
            defaultValue: "standard", labelFor: writingStyleLabel)
          releaseControlIfNeeded(keys: ["writingStyle"])
        }
        .padding(.top, 8)
      }
      .foregroundStyle(palette.text)
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
  }

  @ViewBuilder private func stringSettingPicker(
    key: String, options: [String], defaultValue: String, labelFor: @escaping (String) -> String
  ) -> some View {
    let current = effectiveString(key, defaultValue: defaultValue)
    if canEdit {
      Picker("", selection: Binding(
        get: { current },
        set: { updateSetting(key, .string($0)) }
      )) {
        ForEach(options, id: \.self) { option in
          Text(labelFor(option)).tag(option)
        }
      }
      .pickerStyle(.menu)
    } else {
      Text(labelFor(current)).font(.subheadline).foregroundStyle(palette.text)
    }
  }

  @ViewBuilder private func settingHeader(label: String, keys: [String]) -> some View {
    let isLocked = isSettingLocked(keys)
    HStack {
      Text(label).font(.subheadline.weight(.medium)).foregroundStyle(palette.text)
      Spacer()
      Text(isLocked ? L("Your choice") : L("Suggested by DeepWater"))
        .font(.caption).foregroundStyle(palette.textMuted)
    }
  }

  @ViewBuilder private func releaseControlIfNeeded(keys: [String]) -> some View {
    let edited = keys.contains { editedSettings[$0] != nil }
    let locked = isSettingLocked(keys)
    if edited || (canEdit && locked) {
      HStack(spacing: 10) {
        if edited {
          Text(L("Not sent yet")).font(.caption).foregroundStyle(palette.contentAccent)
        }
        if canEdit && locked {
          Button(L("Let DeepWater choose")) {
            for key in keys {
              if isServerLocked(key) {
                editedSettings[key] = .release
              } else {
                editedSettings.removeValue(forKey: key)
              }
            }
          }
          .font(.caption.weight(.medium))
        }
      }
    }
  }

  // MARK: - Analysis Section

  @ViewBuilder private var analysisSection: some View {
    let analysis = brief["analysis"]
    if case .object = analysis {
      DisclosureGroup(L("The planner’s assessment"), isExpanded: $analysisExpanded) {
        VStack(alignment: .leading, spacing: 8) {
          let approach = analysis["approach"].text.trimmingCharacters(in: .whitespacesAndNewlines)
          if !approach.isEmpty {
            Text(approach).font(.subheadline).foregroundStyle(palette.text)
          }
          if !analysis["complexity"].text.isEmpty {
            factRow(L("Complexity"), complexityLabel(analysis["complexity"].text))
          }
          if !analysis["dataFreshness"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            factRow(L("How current the sources are"), analysis["dataFreshness"].text)
          }
          if !analysis["estimatedReliability"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            factRow(L("How reliable it is likely to be"), analysis["estimatedReliability"].text)
          }
          let sources = analysis["sourceTypes"].items.map(\.text).filter { !$0.isEmpty }
          if !sources.isEmpty {
            factRow(L("Sources it will look for"), sources.joined(separator: ", "))
          }
          let caveats = analysis["caveats"].items.map(\.text).filter { !$0.isEmpty }
          if !caveats.isEmpty {
            ForEach(Array(caveats.enumerated()), id: \.offset) { _, caveat in
              Text("• " + caveat).font(.caption).foregroundStyle(palette.textMuted)
            }
          }
          let recommendedDepth = analysis["recommendedDepth"].text
          if !recommendedDepth.isEmpty {
            HStack {
              Text(L("Suggested depth") + ": " + depthLabel(recommendedDepth))
                .font(.subheadline).foregroundStyle(palette.text)
              Spacer()
              if canEdit && recommendedDepth != effectiveString("depth", defaultValue: "standard") {
                Button(String(format: L("Use %@"), depthLabel(recommendedDepth))) {
                  updateSetting("depth", .string(recommendedDepth))
                }
                .buttonStyle(.bordered)
              }
            }
          }
        }
        .padding(.top, 8)
      }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
      .foregroundStyle(palette.text)
    }
  }

  private func factRow(_ label: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label).font(.caption).foregroundStyle(palette.textMuted)
      Text(value).font(.subheadline).foregroundStyle(palette.text)
    }
  }

  // MARK: - Launched / Finished Run Section

  @ViewBuilder private var runOutcomeSection: some View {
    let plan = CompanionPlans.researchPlan(brief, viewer: api.userID, notice: false)
    VStack(alignment: .leading, spacing: 10) {
      if status == "starting" {
        Text(L("Starting the research…")).font(.subheadline).foregroundStyle(palette.textMuted)
      } else if status == "running" && brief["delivery"]["state"].text != "blocked" {
        Text(L("DeepWater is researching. The result will come back to this conversation."))
          .font(.subheadline).foregroundStyle(palette.textMuted)
      } else if status == "completed" {
        if brief["sourceCount"] != .null {
          Text(String(format: L("Sources: %lld"), Int64(brief["sourceCount"].count)))
            .font(.subheadline).foregroundStyle(palette.textMuted)
        }
        if plan?.summaryNote == true {
          Text(L("Research summary (the full report could not be written)."))
            .font(.subheadline).foregroundStyle(palette.textMuted)
        }
        if plan?.truncated == true {
          Text(String(format: L("The %@ was too long to keep in full, so the end is missing."), reportNoun(brief["reportKind"].text)))
            .font(.subheadline).foregroundStyle(palette.textMuted)
        }
      } else if status == "failed" {
        Text(L("This research didn’t finish.")).font(.subheadline).foregroundStyle(palette.danger)
        if !brief["failure"]["message"].text.isEmpty {
          Text(brief["failure"]["message"].text).font(.caption).foregroundStyle(palette.textMuted)
        }
      } else if status == "cancelled" {
        Text(L("This research was cancelled.")).font(.subheadline).foregroundStyle(palette.textMuted)
      }

      ResearchProgressRows(run: brief)

      if let code = plan?.cancelFailure {
        Text(cancelFailureText(code)).font(.caption).foregroundStyle(palette.danger)
      }

      if let block = plan?.block {
        Text(blockedDeliveryText(block))
          .font(.subheadline).foregroundStyle(palette.warning)
        if block.action == .retry {
          Button(retryingDelivery ? L("Retrying…") : L("Retry import")) {
            Task { await retryDelivery() }
          }
          .buttonStyle(.borderedProminent)
          .disabled(retryingDelivery)
        } else if block.action == .newResearch {
          Button(L("New research")) { replacement = Replacement(freshFor: runID) }
            .buttonStyle(.borderedProminent)
        }
      }

      if status == "failed" && isRequester && brief["origin"]["kind"].text == "person" && !withdrawn {
        Button(L("Start again")) { replacement = Replacement(topic: brief["topic"].text) }
          .buttonStyle(.borderedProminent)
      }

      if let summary = plan?.summary {
        Button(L("Open summary")) {
          close()
          navigate(summary.path)
        }
        .buttonStyle(.borderedProminent)
      }

      if let report = plan?.report {
        Button(String(format: L("Open the %@ in Documents"), reportNoun(brief["reportKind"].text))) {
          close()
          navigate(report.path)
        }
        .buttonStyle(.borderedProminent)
      }

      if plan?.downloadsReport == true {
        Button(brief["reportKind"].text == "summary" ? L("Download summary (.md)") : L("Download report (.md)")) {
          Task { await downloadArtifact(sources: false) }
        }
        .buttonStyle(.bordered)
        .disabled(downloading)
      }

      if plan?.downloadsSources == true {
        Button(L("Download sources (.csv)")) {
          Task { await downloadArtifact(sources: true) }
        }
        .buttonStyle(.bordered)
        .disabled(downloading)
      }

      if plan?.downloadsReport == true {
        Button(copiedMarkdown ? L("Copied") : (copyingMarkdown ? L("Copying…") : L("Copy markdown"))) {
          Task { await copyReportMarkdown() }
        }
        .buttonStyle(.bordered)
        .disabled(copyingMarkdown)
      }

      if let url = plan?.publicURL {
        Link(L("Open on research.deepwater.live"), destination: url)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(palette.link)
      }

      if let actionProblem {
        Text(actionProblem).font(.caption).foregroundStyle(palette.danger)
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
  }

  // MARK: - Bottom Start / Cancel Bar

  @ViewBuilder private var bottomActionBar: some View {
    let cancelWord = isDrafting ? L("Discard brief") : L("Cancel research")
    let offerStart = canStart && !cancelling && !hasPendingCancel
    VStack(alignment: .leading, spacing: 10) {
      Divider().background(palette.divider)
      if offerStart {
        Picker(L("Report format"), selection: $outputTier) {
          Text(L("Full report")).tag("full")
          Text(L("Summary only")).tag("summary")
        }
        .pickerStyle(.segmented)
        .disabled(startingRun)
        if outputTier == "summary" {
          Text(L("Summary only skips final report composition, including Dissertation."))
            .font(.caption).foregroundStyle(palette.textMuted)
        }
        if brief["origin"]["kind"].text == "person" {
          Toggle(L("Publish on research.deepwater.live"), isOn: $publish)
            .font(.subheadline)
            .disabled(startingRun)
          Text(L("Anyone with the link can read the finished report."))
            .font(.caption).foregroundStyle(palette.textMuted)
          if publish {
            Text(L("Will be published on research.deepwater.live.")).font(.caption).foregroundStyle(palette.text)
          }
        }
      }
      if brief["origin"]["kind"].text == "agent" {
        Text(L("An agent started this research, so it stays private to the people who can see this conversation."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }

      if cancelling || hasPendingCancel {
        Text(isDrafting ? L("Discarding this brief…") : L("Stopping this research…"))
          .font(.subheadline).foregroundStyle(palette.textMuted)
      } else if confirmingCancel {
        HStack(spacing: 8) {
          Text(isDrafting ? L("Discard this brief?") : L("Stop this research? It can’t be resumed."))
            .font(.caption).foregroundStyle(palette.textMuted)
          Spacer()
          Button(isDrafting ? L("Discard") : L("Stop research"), role: .destructive) {
            confirmingCancel = false
            Task { await cancelResearch() }
          }
          .buttonStyle(.borderedProminent)
          Button(L("Keep it")) { confirmingCancel = false }
            .buttonStyle(.bordered)
        }
      } else {
        HStack(spacing: 10) {
          if canCancel {
            Button(cancelWord, role: .destructive) { confirmingCancel = true }
              .buttonStyle(.bordered)
          }
          Spacer()
          if offerStart {
            Button(startingRun ? L("Starting…") : (outputTier == "summary" ? L("Start summary") : L("Start full report"))) {
              Task { await startResearch() }
            }
            .buttonStyle(.borderedProminent)
            .disabled(startBlockedReason != nil || startingRun)
          }
        }
      }

      if offerStart, let reason = startBlockedReason {
        Text(reason).font(.caption).foregroundStyle(palette.textMuted)
      }
      if isDrafting && !cancelling && canCancel && brief["cancelFailure"] != .null {
        Text(cancelFailureText(brief["cancelFailure"]["code"].text))
          .font(.caption).foregroundStyle(palette.danger)
      }
      if let actionProblem {
        Text(actionProblem).font(.caption).foregroundStyle(palette.danger)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .background(palette.surface)
  }

  // MARK: - Networking

  private func pollLoop() async {
    await refresh(initial: brief == .null)
    while !Task.isCancelled && shouldPoll {
      try? await Task.sleep(nanoseconds: 2_500_000_000)
      if Task.isCancelled { break }
      await refresh(initial: false)
    }
  }

  private func refresh(initial: Bool) async {
    if initial {
      loading = true
      loadProblem = nil
      loadStatus = nil
    }
    defer { if initial { loading = false } }
    do {
      let next = try await api.get(basePath + "/brief", forceNetwork: true)
      guard !Task.isCancelled else { return }
      brief = next
      legacyRunOnly = false
      loadStatus = nil
      loadProblem = nil
    } catch {
      guard !Task.isCancelled else { return }
      if let failure = error as? ChatFailure, failure.status == 404 {
        do {
          let fallback = try await api.get(basePath, forceNetwork: true)
          guard !Task.isCancelled else { return }
          if fallback["id"].text == runID {
            brief = fallback
            legacyRunOnly = true
            loadStatus = nil
            loadProblem = nil
            return
          }
        } catch {
          if initial {
            loadStatus = (error as? ChatFailure)?.status
            loadProblem = L("Couldn’t load this research.")
          }
          return
        }
      }
      if initial {
        loadStatus = (error as? ChatFailure)?.status
        loadProblem = L("Couldn’t load this research.")
      }
    }
  }

  private func sendReply(text: String) async {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= 20_000, canEdit, !isReplying, !sendingReply else { return }
    sendingReply = true
    actionProblem = nil
    lastSentReply = trimmed
    changed = []
    sentEdits = draft
    defer { sendingReply = false }

    var body: [String: Any] = ["actionId": replyActionID, "message": trimmed]
    let edits = buildEditsPayload()
    if edits.hasAny {
      guard case .number(let rev) = brief["revision"] else {
        actionProblem = String(format: L("You can start once %@ has answered."), plannerName)
        return
      }
      body["baseRevision"] = Int(rev)
      if let pillars = edits.pillars { body["pillars"] = pillars }
      if let settings = edits.settings { body["settings"] = settings }
    }

    do {
      let next = try await api.get(basePath + "/messages", "POST", body)
      brief = next
      replyText = ""
      sentEdits = ResearchBriefDraft()
      editedPillars = nil
      editedSettings = [:]
      replyActionID = UUID().uuidString
      pollEpoch += 1
    } catch {
      handleActionError(error, .reply, actionID: &replyActionID)
      await refresh(initial: false)
    }
  }

  private func startResearch() async {
    guard canStart, startBlockedReason == nil, !startingRun else { return }
    guard case .number(let rev) = brief["revision"] else { return }
    startingRun = true
    actionProblem = nil
    changed = []
    sentEdits = draft
    defer { startingRun = false }

    var body: [String: Any] = [
      "actionId": startActionID,
      "revision": Int(rev),
      "outputTier": outputTier,
    ]
    if brief["origin"]["kind"].text == "person" {
      body["public"] = publish
    }
    let edits = buildEditsPayload()
    if let pillars = edits.pillars { body["pillars"] = pillars }
    if let settings = edits.settings { body["settings"] = settings }

    do {
      let updatedRun = try await api.get(basePath + "/start", "POST", body)
      if updatedRun["id"].text == runID {
        brief = updatedRun
      }
      editedPillars = nil
      editedSettings = [:]
      startActionID = UUID().uuidString
      pollEpoch += 1
    } catch {
      handleActionError(error, .start, actionID: &startActionID)
      await refresh(initial: false)
    }
  }

  private func cancelResearch() async {
    guard canCancel, !cancelling else { return }
    cancelling = true
    actionProblem = nil
    defer { cancelling = false }
    do {
      _ = try await api.get(basePath + "/cancel", "POST", ["actionId": cancelActionID])
      cancelActionID = UUID().uuidString
      await refresh(initial: false)
      pollEpoch += 1
    } catch {
      handleActionError(error, .cancel, actionID: &cancelActionID)
      await refresh(initial: false)
    }
  }

  private func retryDelivery() async {
    guard !retryingDelivery else { return }
    retryingDelivery = true
    actionProblem = nil
    defer { retryingDelivery = false }
    do {
      let updated = try await api.get(basePath + "/deliver", "POST", ["actionId": deliverActionID])
      if updated["id"].text == runID { brief = updated }
      deliverActionID = UUID().uuidString
      await refresh(initial: false)
    } catch {
      handleActionError(error, .deliver, actionID: &deliverActionID)
    }
  }

  private func downloadArtifact(sources: Bool) async {
    guard !downloading else { return }
    downloading = true
    actionProblem = nil
    defer { downloading = false }
    do {
      let data = try await api.bytes(basePath + "/artifacts/" + (sources ? "sources.csv" : "report.md"))
      let file = try CompanionFile.make(data, name: CompanionPlans.researchFileName(brief, sources: sources))
      lastSharedFile = file
      sharedFile = file
    } catch {
      actionProblem = L("That file couldn’t be downloaded. Try again.")
    }
  }

  private func copyReportMarkdown() async {
    guard !copyingMarkdown else { return }
    copyingMarkdown = true
    actionProblem = nil
    defer { copyingMarkdown = false }
    do {
      let report = try await api.get(basePath + "/artifacts/report", forceNetwork: true)
      guard !report["markdown"].text.isEmpty else { throw ChatFailure(message: "") }
      UIPasteboard.general.string = report["markdown"].text
      copiedMarkdown = true
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      copiedMarkdown = false
    } catch {
      actionProblem = L("The report couldn’t be read for copying. Try again.")
    }
  }

  private func handleActionError(_ error: Error, _ action: ResearchWords.Action, actionID: inout String) {
    let refusal = ResearchWords.refusal(error, action, admin: admin)
    if !refusal.retrySame { actionID = UUID().uuidString }
    actionProblem = refusal.message
  }

  // MARK: - Edit & Setting Helpers

  private func buildEditsPayload() -> (pillars: [String]?, settings: [String: Any]?, hasAny: Bool) {
    var payloadPillars: [String]?
    if editedPillars != nil {
      let serverPillars = brief["pillars"].items.map(\.text)
      let cleaned = cleanedPillars
      if cleaned != serverPillars { payloadPillars = cleaned }
    }
    var payloadSettings: [String: Any] = [:]
    for (key, edit) in editedSettings {
      payloadSettings[key] = edit.jsonValue
    }
    let settingsDict = payloadSettings.isEmpty ? nil : payloadSettings
    return (payloadPillars, settingsDict, payloadPillars != nil || settingsDict != nil)
  }

  private var lockedSettingsSet: Set<String> {
    var keys = Set(brief["lockedSettings"].items.map(\.text))
    for (key, edit) in editedSettings {
      if case .release = edit { keys.remove(key) }
      else { keys.insert(key) }
    }
    return keys
  }

  private func isServerLocked(_ key: String) -> Bool {
    brief["lockedSettings"].items.contains { $0.text == key }
  }

  private func isSettingLocked(_ keys: [String]) -> Bool {
    keys.contains { lockedSettingsSet.contains($0) }
  }

  private func effectiveString(_ key: String, defaultValue: String) -> String {
    if case .string(let edited) = editedSettings[key] { return edited }
    let value = brief["settings"][key].text
    return value.isEmpty ? defaultValue : value
  }

  private var effectiveLanguages: [String] {
    if case .languages(let edited) = editedSettings["languages"] { return edited }
    return brief["settings"]["languages"].items.map(\.text).filter { !$0.isEmpty }
  }

  private var currentReportDetail: String {
    if effectiveString("reportLength", defaultValue: "standard") == "dissertation" { return "dissertation" }
    return effectiveString("chapterDepth", defaultValue: "standard")
  }

  private func updateSetting(_ key: String, _ edit: SettingEdit) {
    switch edit {
    case .string(let nextValue):
      let serverVal = brief["settings"][key].text
      if !serverVal.isEmpty && serverVal == nextValue && isServerLocked(key) {
        editedSettings.removeValue(forKey: key)
      } else {
        editedSettings[key] = edit
      }
    case .languages(let nextList):
      let serverList = brief["settings"]["languages"].items.map(\.text).filter { !$0.isEmpty }
      if serverList == nextList && isServerLocked(key) {
        editedSettings.removeValue(forKey: key)
      } else {
        editedSettings[key] = edit
      }
    case .release:
      editedSettings[key] = .release
    }
  }

  private func updateReportDetail(_ detail: String) {
    if detail == "dissertation" {
      updateSetting("chapterDepth", .string("exhaustive"))
      updateSetting("reportLength", .string("dissertation"))
    } else {
      updateSetting("chapterDepth", .string(detail))
      updateSetting("reportLength", .string("standard"))
    }
  }

  // MARK: - Copy Mappers

  private func pendingActionErrorText(_ code: String) -> String {
    switch code {
    case "brief_limit": return L("You have too many research briefs open. Start or cancel one, then try again.")
    case "message_limit": return L("This brief has reached its message limit. Start the research, or open a new brief.")
    case "budget_exceeded": return L("Your organisation does not have enough credit left for this research.")
    case "forbidden": return L("You cannot do that on this research brief.")
    case "identity_required": return L("Sign in again to continue this brief.")
    case "unavailable": return L("DeepWater could not be reached. Try again in a moment.")
    default: return L("DeepWater could not accept that request.")
    }
  }

  private func cancelFailureText(_ code: String) -> String {
    switch code {
    case "unavailable":
      return L("DeepWater could not be reached, so this research was not cancelled. Try again in a few minutes.")
    case "identity_required":
      return L("Your sign-in could not be confirmed, so this research was not cancelled. Sign in again, then try again.")
    case "not_ready":
      return L("DeepWater is not ready for this team right now, so this research was not cancelled.")
    case "forbidden":
      return L("DeepWater did not accept this cancellation, so the research is still open.")
    default:
      return L("DeepWater could not cancel this research, so it is still open. Try again.")
    }
  }

  private func blockedDeliveryText(_ block: CompanionPlans.ResearchBlock) -> String {
    switch (block.reason, block.requester) {
    case ("knowledge_destination_unavailable", true):
      return L("Its page in Documents was deleted or changed before the result could be saved. Retry import puts it back.")
    case ("ledger_unavailable", true):
      return L("DeepWater couldn’t hand the report over just now. Retry import to try again.")
    case ("requester_identity_changed", true):
      return L("Start a new research brief to continue. The permission for this one is no longer valid.")
    case ("requester_identity_changed", false):
      return L("The permission for this research is no longer valid. The requester needs to start a new brief.")
    case ("report_expired", _): return L("The report is no longer available to import.")
    case ("report_malformed", _): return L("The report couldn’t be read.")
    default: return L("The result couldn’t be saved to Documents yet. The person who asked for it can retry.")
    }
  }

  private func reportNoun(_ kind: String) -> String {
    switch kind {
    case "full": return L("full report")
    case "summary": return L("research summary")
    default: return L("report")
    }
  }

  private func localizedLanguageName(_ code: String) -> String {
    Locale.current.localizedString(forLanguageCode: code)?.localizedCapitalized ?? code
  }

  private func depthLabel(_ value: String) -> String {
    switch value {
    case "light": return L("Light")
    case "deep": return L("Deep")
    case "heavy": return L("Heavy")
    default: return L("Standard")
    }
  }

  private func depthDescription(_ value: String) -> String {
    switch value {
    case "light": return L("A quick orientation.")
    case "deep": return L("Wider reading and more checking.")
    case "heavy": return L("The broadest, most thorough research.")
    default: return L("Balanced coverage for most questions.")
    }
  }

  private func chapterDepthLabel(_ value: String) -> String {
    switch value {
    case "brief": return L("Brief")
    case "detailed": return L("Detailed")
    case "exhaustive": return L("Exhaustive")
    case "dissertation": return L("Dissertation")
    default: return L("Standard")
    }
  }

  private func searchQualityLabel(_ value: String) -> String {
    value == "premium" ? L("Premium — reads more results for each search") : L("Standard")
  }

  private func recencyLabel(_ value: String) -> String {
    switch value {
    case "day": return L("The past day")
    case "week": return L("The past week")
    case "month": return L("The past month")
    case "year": return L("The past year")
    default: return L("Any time")
    }
  }

  private func writingStyleLabel(_ value: String) -> String {
    switch value {
    case "scientific": return L("Scientific")
    case "literary": return L("Literary")
    case "newsweekly": return L("News weekly")
    case "plain": return L("Plain")
    case "narrative": return L("Narrative")
    case "explanatory": return L("Explanatory")
    case "executive": return L("Executive")
    default: return L("Standard")
    }
  }

  private func complexityLabel(_ value: String) -> String {
    switch value {
    case "low": return L("Low")
    case "high": return L("High")
    case "very_high": return L("Very high")
    default: return L("Medium")
    }
  }

  // MARK: - Option Tables (packages/schemas/src/deep-water-brief-vocabulary.ts)

  private static let depthOptions = ["light", "standard", "deep", "heavy"]
  private static let reportDetailOptions = ["brief", "standard", "detailed", "exhaustive", "dissertation"]
  private static let searchQualityOptions = ["standard", "premium"]
  private static let recencyOptions = ["any", "day", "week", "month", "year"]
  private static let writingStyleOptions = [
    "standard", "scientific", "literary", "newsweekly", "plain", "narrative", "explanatory", "executive",
  ]
  private static let outputLanguageCodes = [
    "en", "cs", "es", "de", "it", "zh", "ja", "fr", "pt", "ar", "ru", "ko",
  ]
  private static let sourceLanguageCodes = [
    "en", "zh", "es", "ar", "hi", "fr", "pt", "ru", "de", "ja", "ko", "it",
    "bn", "my", "fil", "gu", "id", "jv", "kn", "km", "lo", "ms", "ml", "mn",
    "mr", "ne", "pa", "si", "ta", "te", "th", "ur", "uz", "vi", "he", "ku",
    "fa", "tr", "am", "ha", "ig", "mg", "so", "sw", "yo", "zu", "sq", "hy",
    "az", "eu", "be", "bs", "bg", "ca", "hr", "cs", "da", "nl", "et", "fi",
    "gl", "ka", "el", "hu", "is", "ga", "kk", "lv", "lt", "lb", "mk", "mt",
    "no", "pl", "ro", "sr", "sk", "sl", "sv", "uk", "cy", "ht", "mi",
  ]
}
