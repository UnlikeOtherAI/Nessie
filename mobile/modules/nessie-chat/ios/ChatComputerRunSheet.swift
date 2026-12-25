import SwiftUI

/// What an agent may do on a computer, each choice binding exactly the reviewed operations it names.
private struct ChatComputerOperation: Identifiable {
  let id: String
  let keys: [String]
  let title: String
  let detail: String

  static func all() -> [Self] {
    [
      Self(id: "file.list", keys: ["file.list"], title: L("List workspace files"),
        detail: L("The agent sees the names of the files in the folders this computer shares.")),
      Self(id: "file.read", keys: ["file.read"], title: L("Read a workspace file"),
        detail: L("The agent reads one file from the folders this computer shares.")),
      Self(id: "file.write", keys: ["file.write"], title: L("Write a draft copy"),
        detail: L("The agent writes in a separate copy of the folder; the original files stay as they are.")),
      Self(id: "file.write+workspace.review", keys: ["file.write", "workspace.review"],
        title: L("Write and review a draft copy"),
        detail: L("The agent writes in a separate copy and lists what it changed for you to review. Nothing reaches the original files until you apply it.")),
      Self(id: "browser", keys: ["browser.open", "browser.observe", "browser.act", "sandbox.stop"],
        title: L("Act in an approved site"),
        detail: L("The agent opens one site the computer’s owner allowed, reads it, and clicks and types in it. Check the site with the owner first: the list of allowed sites stays on the computer.")),
      Self(id: "command", keys: ["command.run", "workspace.review", "sandbox.stop"],
        title: L("Run and review a workspace command"),
        detail: L("The agent runs one of the programs this computer allows, in a separate copy of the folder, and lists what changed for you to review before anything is applied.")),
      Self(id: "coding", keys: ["coding.launch", "coding.observe", "workspace.review", "sandbox.stop"],
        title: L("Work in a managed Codex session"),
        detail: L("The agent starts one Codex task in a separate copy on the computer. Its sign-in stays on the computer; Nessie sees only how the task is going and what it changed, never what it printed.")),
      Self(id: "mcp", keys: ["mcp.tools", "mcp.call"], title: L("Local apps on this computer"),
        detail: L("Programs this computer’s owner enabled in its local configuration — for example a local browser or a coding agent. The agent sees each program’s own tools.")),
    ]
  }
}

private struct ChatComputerChoice: Identifiable {
  let handle: String
  let scope: String
  let keys: [String]
  var id: String { handle }
}

/// A run on a computer, started by a person from the conversation. They pick an agent the room runs and what
/// it may do, see only what kind of computer is ready, and the server revalidates every grant when it binds.
@MainActor struct ChatComputerRunSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let context: ChatComposerContext
  /// Set by a trigger's link: the agent and what it may do are then fixed.
  let repositoryAgent: String?
  /// The message the run was started with, or nothing when the sheet was cancelled.
  let done: (String?) -> Void
  @State private var agentID: String
  @State private var operationID: String
  @State private var instruction: String
  @State private var choices: [ChatComputerChoice] = []
  @State private var handle = ""
  @State private var explanation: String?
  @State private var checking = false
  @State private var launching = false
  @State private var problem: String?
  private let operations = ChatComputerOperation.all()

  init(
    api: ChatAPI, context: ChatComposerContext, instruction: String, repositoryAgent: String? = nil,
    done: @escaping (String?) -> Void
  ) {
    self.api = api
    self.context = context
    self.done = done
    self.repositoryAgent = repositoryAgent
    _agentID = State(initialValue: repositoryAgent ?? context.boundAgents.first?.id ?? "")
    _operationID = State(initialValue: repositoryAgent == nil ? "file.list" : "mcp")
    _instruction = State(initialValue: instruction)
  }

  private var operation: ChatComputerOperation? { operations.first { $0.id == operationID } }
  private var canLaunch: Bool {
    let words = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
    return !handle.isEmpty && !agentID.isEmpty && !words.isEmpty && words.count <= ChatComposerLimits.characters
      && operation != nil && !launching
  }

  private func scopeName(_ kind: String) -> String {
    switch kind {
    case "project": L("Project computer")
    case "organization": L("Organisation computer")
    default: L("Private computer")
    }
  }

  private func reason(_ code: String) -> String {
    switch code {
    case "credential_unavailable": L("a sign-in the computer needs is missing")
    case "descriptor_unreviewed": L("its owner has not approved this on the computer yet")
    case "executor_not_discoverable": L("no computer is shared with this agent here")
    case "executor_offline": L("the computers it could use are offline")
    case "owner_paused": L("its owner paused the computer it would use")
    case "local_policy_denied": L("the computer’s own settings do not allow it")
    case "logical_tool_ungranted": L("the agent has not been given this tool")
    case "operation_ungranted": L("the agent may not do this on any computer")
    case "scope_mismatch": L("no computer is shared with this project")
    default: L("no computer that can do this is online")
    }
  }

  private func check() async {
    guard let operation, !agentID.isEmpty else { return }
    checking = true
    choices = []
    handle = ""
    explanation = nil
    problem = nil
    defer { checking = false }
    var body: [String: Any] = ["agentId": agentID, "operationKeys": operation.keys]
    let project = context.channel["projectId"].text
    if !project.isEmpty { body["projectId"] = project }
    do {
      let answer = try await api.get("/api/v1/executors/executor-availability", "POST", body)
      try Task.checkCancellation()
      let eligible = answer["candidates"].items.compactMap { entry -> ChatComputerChoice? in
        let keys = entry["operationKeys"].items.map(\.text)
        guard operation.keys.allSatisfy(keys.contains), !entry["handle"].text.isEmpty else { return nil }
        return ChatComputerChoice(handle: entry["handle"].text, scope: entry["scopeKind"].text, keys: keys)
      }
      choices = eligible
      if eligible.count == 1, let only = eligible.first { handle = only.handle }
      if eligible.isEmpty {
        let because = reason(answer["explanations"].items.first?["reason"].text ?? "")
        explanation = String(format: L("No computer ready: %@."), because)
      }
    } catch where !Task.isCancelled {
      problem = (error as? ChatFailure)?.message ?? L("Could not check which computers are ready. Try again.")
    } catch {}
  }

  private func launch() async {
    guard canLaunch, let operation else { return }
    launching = true
    problem = nil
    defer { launching = false }
    do {
      let started = try await api.get(
        "/api/v1/executors/threads/" + context.thread + "/executor-runs", "POST",
        ["agentId": agentID, "candidateHandle": handle,
         "content": instruction.trimmingCharacters(in: .whitespacesAndNewlines), "operationKeys": operation.keys])
      done(started["messageId"].text)
    } catch where !Task.isCancelled {
      problem = (error as? ChatFailure)?.message ?? L("The run could not be started. Try again.")
    } catch {}
  }

  var body: some View {
    NavigationStack {
      Form {
        if repositoryAgent != nil {
          Text(L("repository.connect")).font(.footnote).listRowBackground(palette.controlSurface)
        }
        ChatExecutorLeases(api: api, thread: context.thread, agents: context.agents, everything: true)
        Section {
          Text(L("Choose an agent from this conversation and what it may do on a computer. You see only what kind of computer it is; its name and who else can use it stay private."))
            .font(.footnote).foregroundStyle(palette.textMuted)
          Picker(L("Agent"), selection: $agentID) {
            ForEach(context.boundAgents, id: \.id) { Text($0.label).tag($0.id) }
          }.disabled(repositoryAgent != nil)
        }.listRowBackground(palette.controlSurface)
        Section {
          Picker(L("What it may do"), selection: $operationID) {
            ForEach(operations) { Text($0.title).tag($0.id) }
          }.disabled(repositoryAgent != nil)
        } footer: {
          Text(operation?.detail ?? "")
        }.listRowBackground(palette.controlSurface)
        Section(L("Computer")) {
          if checking { ProgressView().tint(palette.link) }
          if let explanation { Text(explanation).font(.footnote).foregroundStyle(palette.textMuted) }
          ForEach(Array(choices.enumerated()), id: \.element.id) { index, choice in
            Button {
              handle = choice.handle
            } label: {
              HStack {
                Text(scopeName(choice.scope) + (choices.count > 1 ? " \(index + 1)" : ""))
                Spacer()
                Text(L("Ready for 5 minutes")).font(.caption).foregroundStyle(palette.textMuted)
                if handle == choice.handle { Image(systemName: "checkmark").foregroundStyle(palette.contentAccent) }
              }.contentShape(Rectangle())
            }.buttonStyle(.plain)
          }
        }.listRowBackground(palette.controlSurface)
        Section(L("Instruction")) {
          TextEditor(text: $instruction).frame(minHeight: 110)
            .overlay(alignment: .topLeading) {
              if instruction.isEmpty {
                Text(L("Tell the agent what to do on the computer.")).foregroundStyle(palette.textMuted)
                  .padding(.top, 8).padding(.leading, 5).allowsHitTesting(false)
              }
            }
        }.listRowBackground(palette.controlSurface)
        if let problem { Text(problem).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface) }
      }
      .scrollContentBackground(.hidden).background(palette.surface).foregroundStyle(palette.text)
      .navigationTitle(L("Run on a computer")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { done(nil) }.disabled(launching) }
        ToolbarItem(placement: .confirmationAction) {
          if launching {
            ProgressView().tint(palette.link)
          } else {
            Button(L("Start computer run")) { Task { await launch() } }.disabled(!canLaunch)
          }
        }
      }
    }
    .tint(palette.link)
    .task(id: agentID + "|" + operationID) { await check() }
    .interactiveDismissDisabled(launching)
    .presentationDetents([.large]).presentationBackground(palette.surface)
  }
}
