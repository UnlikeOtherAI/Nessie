import NessieUI
import SwiftUI

/// Where a research is asked from, so that its result comes back there.
struct ResearchOrigin: Equatable {
  var channel = ""
  var thread = ""
  var root = ""

  /// The person's own research: the result comes back to their Personal Assistant conversation.
  static let personal = ResearchOrigin()

  init(channel: String = "", thread: String = "", root: String = "") {
    (self.channel, self.thread, self.root) = (channel, thread, root)
  }

  init(_ origin: ChatValue) {
    let (channel, thread) = (origin["channelId"].text, origin["threadId"].text)
    if channel.isEmpty || thread.isEmpty { self = .personal } else {
      self.init(channel: channel, thread: thread, root: origin["rootMessageId"].text)
    }
  }

  var body: [String: Any] {
    guard !thread.isEmpty else { return ["kind": "personal"] }
    var body: [String: Any] = ["kind": "thread", "channelId": channel, "threadId": thread]
    if !root.isEmpty { body["rootMessageId"] = root }
    return body
  }

  var draftKey: String {
    if thread.isEmpty { return "personal" }
    return root.isEmpty ? thread : thread + ":" + root
  }
}

/// A new research, from every doorway: the message box, the research list, "Start again" and "New research".
/// What is typed is kept on the device per place with the key it was last sent with, so the same key opens a
/// brief whose answer was lost. `freshFor` is a research whose permission was withdrawn: its replacement is a
/// creation of its own.
@MainActor struct ChatResearchNewSheet: View {
  private enum Phase: Equatable {
    case loading, unread, ready
    case blocked(String)
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.researchSignOut) private var environmentSignOut
  let api: ChatAPI
  var origin = ResearchOrigin.personal
  var topic = ""
  var freshFor = ""
  let navigate: (String) -> Void
  let close: () -> Void
  var signOut: (() -> Void)?

  @State private var draft = ResearchNewDraft()
  @State private var restored = false
  @State private var phase = Phase.loading
  @State private var admin = false
  @State private var sending = false
  @State private var problem: String?
  @State private var createdRunID: String?

  private var store: ResearchDraftStore<ResearchNewDraft> {
    let suffix = freshFor.isEmpty ? "" : ":after:" + freshFor
    return ResearchDraftStore(api: api, name: "new/" + origin.draftKey + suffix)
  }

  private var asked: String { draft.topic.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var background: String { draft.background.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var valid: Bool { (3...20_000).contains(asked.count) && background.count <= 50_000 }

  var body: some View {
    Group {
      if let createdRunID {
        ChatResearchBriefView(
          api: api, runID: createdRunID, navigate: navigate, close: close, signOut: signOut ?? environmentSignOut)
      } else {
        form
      }
    }
    .presentationBackground(palette.surface)
  }

  private var form: some View {
    NavigationStack {
      NessieScreen(surface: .grouped) {
        switch phase {
        case .loading:
          ProgressView().tint(palette.link).frame(maxWidth: .infinity)
        case .unread:
          NessieNotice(
            L("Whether DeepWater can research for this team couldn’t be checked just now."), tone: .warning
          ) {
            NessieButton(L("Try again"), variant: .secondary) { Task { await load() } }
          }
          .nessiePageMargin()
        case .blocked(let state): blocked(state)
        case .ready: fields
        }
      }
      .navigationTitle(L("Research with DeepWater"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: close).disabled(sending) }
      }
    }
    .task {
      restore()
      await load()
    }
    .onChange(of: draft) { _, next in if restored && createdRunID == nil { store.save(next) } }
    .interactiveDismissDisabled(sending)
  }

  @ViewBuilder private func blocked(_ state: String) -> some View {
    let said = ResearchWords.readiness(state, admin: admin)
    NessieEmptyState(said.title, icon: .search)
    Text(said.message).nessieText(.footnote, .inkMuted).nessiePageMargin()
    if admin && ["team_off", "contract_outdated"].contains(state) {
      NessieButton(L("Open DeepWater settings"), variant: .secondary, fullWidth: true) {
        close()
        navigate("/admin/apps/deep-water")
      }
      .nessiePageMargin()
    }
    if state == "account_not_linked", let signOut = signOut ?? environmentSignOut {
      NessieButton(L("Sign in again"), variant: .primary, fullWidth: true, action: signOut).nessiePageMargin()
    }
  }

  @ViewBuilder private var fields: some View {
    NessieFormField(
      L("What do you want to research?"), isRequired: true,
      help: L("""
        Ask the question you want answered. DeepWater’s research planner will reply with questions and a plan.
        """)
    ) {
      NessieTextArea(L("What do you want to research?"), text: $draft.topic, minLines: 4)
    }
    .nessiePageMargin()
    if !asked.isEmpty && !(3...20_000).contains(asked.count) {
      NessieNotice(L("Enter a research question between 3 and 20,000 characters."), tone: .danger).nessiePageMargin()
    }
    NessieFormField(
      L("Background"), help: L("Optional: who it’s for, what you already know, or what to leave out.")
    ) {
      NessieTextArea(L("Background"), text: $draft.background)
    }
    .nessiePageMargin()
    if background.count > 50_000 {
      NessieNotice(L("Use 50,000 characters or fewer."), tone: .danger).nessiePageMargin()
    }
    if let problem { NessieNotice(problem, tone: .danger).nessiePageMargin() }
    NessieButton(L("Plan with DeepWater"), variant: .primary, fullWidth: true, isLoading: sending) {
      Task { await plan() }
    }
    .disabled(!valid || sending)
    .nessiePageMargin()
  }

  private func restore() {
    guard !restored else { return }
    draft = store.read() ?? ResearchNewDraft()
    // What the person typed before is kept; the doorway's words only fill an empty form, as on the web.
    if draft.topic.isEmpty { draft.topic = topic }
    restored = true
  }

  private func load() async {
    phase = .loading
    do {
      let products = try await api.get("/api/v1/integrations/products", forceNetwork: true)
      let person = try? await api.get("/api/auth/me")
      admin = person?["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) } ?? false
      let verdict = products.items.first { $0["slug"].text == "deep-water" }?["research"]["state"].text ?? ""
      let known = ["team_off", "contract_outdated", "account_not_linked", "unavailable"]
      phase = verdict == "ready" ? .ready : known.contains(verdict) ? .blocked(verdict) : .unread
    } catch {
      phase = .unread
    }
  }

  private func plan() async {
    guard valid, !sending else { return }
    sending = true
    problem = nil
    defer { sending = false }
    var body: [String: Any] = ["origin": origin.body, "topic": asked]
    if !background.isEmpty { body["context"] = background }
    let request = String(data: (try? JSONSerialization.data(withJSONObject: body, options: .sortedKeys)) ?? Data(),
      encoding: .utf8) ?? ""
    if draft.sent != request || draft.actionID.isEmpty {
      draft.sent = request
      draft.actionID = UUID().uuidString
    }
    // Kept before the request leaves.
    store.save(draft)
    body["actionId"] = draft.actionID
    do {
      let brief = try await api.get(String(CompanionPlans.researchRuns.dropLast()), "POST", body)
      guard UUID(uuidString: brief.id) != nil else { throw ChatFailure(message: "", code: "INVALID_RESPONSE") }
      store.clear()
      createdRunID = brief.id
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      let refusal = ResearchWords.refusal(error, .create, admin: admin)
      if !refusal.retrySame { (draft.sent, draft.actionID) = ("", "") }
      problem = refusal.message
    }
  }
}
