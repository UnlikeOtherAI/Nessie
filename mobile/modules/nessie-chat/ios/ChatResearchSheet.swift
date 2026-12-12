import SwiftUI

/// Research with DeepWater from the message box: it says whether this person can start one and why not, and
/// when they can, opens the brief for the question typed so far. The brief itself (the planner's questions, the
/// agreed pillars, Start) is the web screen the research opens in.
@MainActor struct ChatResearchSheet: View {
  private enum Phase: Equatable {
    case loading, unread
    case blocked(String)
    case ready
  }

  @EnvironmentObject private var palette: ChatPalette
  let model: ChatComposerModel
  let context: ChatComposerContext
  let navigate: (String) -> Void
  let close: () -> Void
  @State private var topic: String
  @State private var background = ""
  @State private var phase = Phase.loading
  @State private var admin = false
  @State private var actionID = UUID().uuidString
  @State private var starting = false
  @State private var problem: String?
  @State private var createdRunID: String?

  private var contextValid: Bool {
    background.trimmingCharacters(in: .whitespacesAndNewlines).count <= 50_000
  }

  init(
    model: ChatComposerModel, context: ChatComposerContext, topic: String, navigate: @escaping (String) -> Void,
    close: @escaping () -> Void
  ) {
    self.model = model
    self.context = context
    self.navigate = navigate
    self.close = close
    _topic = State(initialValue: topic)
  }

  private var valid: Bool {
    (3...20_000).contains(topic.trimmingCharacters(in: .whitespacesAndNewlines).count)
  }

  private func words(_ state: String) -> (title: String, message: String) {
    switch (state, admin) {
    case ("team_off", true):
      (L("DeepWater is off"), L("DeepWater is off for this team. Turn it on to start research from any conversation."))
    case ("team_off", false):
      (L("DeepWater is off"), L("DeepWater is off for this team. Ask a team owner or admin to turn it on."))
    case ("contract_outdated", true):
      (L("DeepWater needs updating"),
        L("DeepWater needs updating for this team before research can start. Updating takes a moment."))
    case ("contract_outdated", false):
      (L("DeepWater needs updating"),
        L("DeepWater needs updating for this team. Ask a team owner or admin to update it."))
    case ("account_not_linked", _):
      (L("Sign in to use DeepWater"),
        L("Your sign-in isn’t linked to your organization’s account for this team. Sign in again with your organization account to start research."))
    default:
      (L("DeepWater isn’t available"),
        L("DeepWater can’t be reached for this team right now. Try again in a little while."))
    }
  }

  private func load() async {
    phase = .loading
    do {
      let products = try await model.api.get("/api/v1/integrations/products")
      admin = await model.viewerIsOrganizationAdmin()
      let verdict = products.items.first { $0["slug"].text == "deep-water" }?["research"]["state"].text ?? "unavailable"
      let known = ["ready", "team_off", "contract_outdated", "account_not_linked", "unavailable"]
      phase = !known.contains(verdict) ? .unread : (verdict == "ready" ? .ready : .blocked(verdict))
    } catch {
      phase = .unread
    }
  }

  private func plan() async {
    guard valid, contextValid, !starting else { return }
    starting = true
    problem = nil
    defer { starting = false }
    var origin: [String: Any] = ["kind": "thread", "channelId": context.channel.id, "threadId": context.thread]
    if let root = context.root { origin["rootMessageId"] = root }
    var body: [String: Any] = [
      "actionId": actionID,
      "origin": origin,
      "topic": topic.trimmingCharacters(in: .whitespacesAndNewlines),
    ]
    let trimmedBackground = background.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedBackground.isEmpty { body["context"] = trimmedBackground }
    do {
      let brief = try await model.api.get("/api/v1/integrations/products/deep-water/research-runs", "POST", body)
      guard UUID(uuidString: brief.id) != nil else { throw ChatFailure(message: L("Check your connection, then try again.")) }
      createdRunID = brief.id
    } catch {
      guard model.api.isActive, !(error is CancellationError) else { return }
      problem = model.failureText(error, fallback: L("Check your connection, then try again."))
    }
  }

  @ViewBuilder private var content: some View {
    switch phase {
    case .loading:
      ProgressView().tint(palette.link).frame(maxWidth: .infinity)
    case .unread:
      notice(
        L("DeepWater’s status couldn’t be loaded"),
        L("Whether DeepWater can research for this team couldn’t be checked just now."))
      Button(L("Try again")) { Task { await load() } }
    case .blocked(let state):
      let said = words(state)
      notice(said.title, said.message)
      if admin && state != "account_not_linked" && state != "unavailable" {
        Button(L("Open DeepWater settings")) {
          close()
          navigate("/admin/apps/deep-water")
        }
      }
    case .ready:
      Text(L("What do you want to research?")).font(.headline).foregroundStyle(palette.text)
      Text(L("Ask the question you want answered. DeepWater’s research planner will reply with questions and a plan."))
        .font(.footnote).foregroundStyle(palette.textMuted)
      TextEditor(text: $topic).frame(minHeight: 120).scrollContentBackground(.hidden).padding(8)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(palette.text)
        .disabled(starting)
      if !valid && !topic.isEmpty {
        Text(L("Enter a research question between 3 and 20,000 characters.")).font(.footnote)
          .foregroundStyle(palette.danger)
      }
      Text(L("Background")).font(.headline).foregroundStyle(palette.text).padding(.top, 4)
      Text(L("Optional: who it’s for, what you already know, or what to leave out."))
        .font(.footnote).foregroundStyle(palette.textMuted)
      TextEditor(text: $background).frame(minHeight: 88).scrollContentBackground(.hidden).padding(8)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(palette.text)
        .disabled(starting)
      if !contextValid {
        Text(L("Use 50,000 characters or fewer.")).font(.footnote).foregroundStyle(palette.danger)
      }
      if let problem { Text(problem).font(.footnote).foregroundStyle(palette.danger) }
    }
  }

  private func notice(_ title: String, _ message: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title).font(.headline).foregroundStyle(palette.text)
      Text(message).font(.subheadline).foregroundStyle(palette.textMuted)
    }
  }

  var body: some View {
    Group {
      if let createdRunID {
        ChatResearchBriefView(api: model.api, runID: createdRunID, navigate: navigate, close: close)
      } else {
        NavigationStack {
          ScrollView { VStack(alignment: .leading, spacing: 12) { content }.padding(16) }
            .background(palette.surface)
            .navigationTitle(L("Research with DeepWater")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: close).disabled(starting) }
              if phase == .ready {
                ToolbarItem(placement: .confirmationAction) {
                  if starting {
                    ProgressView().tint(palette.link)
                  } else {
                    Button(L("Plan with DeepWater")) { Task { await plan() } }
                      .disabled(!valid || !contextValid)
                  }
                }
              }
            }
        }
        .tint(palette.link).task { await load() }
        .interactiveDismissDisabled(starting)
      }
    }
    .presentationDetents(createdRunID == nil ? [.medium, .large] : [.large])
    .presentationBackground(palette.surface)
  }
}
