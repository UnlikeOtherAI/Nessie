import SwiftUI

/// Step 3: who answers, with Nessie's Support agent offered in one press while nobody drafts or replies.
struct AccountsWidgetAnswers: View {
  let context: AccountsWidgetContext
  let agents: [ChatValue]?
  let reload: () -> Void
  @StateObject private var action = AccountsAction()

  var body: some View {
    let answering = agents?.contains { ["auto", "draft"].contains($0["mode"].text) }
    Section(accountsText("web.answers.title")) {
      AccountsHint(text: accountsText("web.answers.lead") + " " + accountsText("web.answers.aiDisclosure"))
      if context.endpoint["canManageAgents"].yes && answering == false { offer }
    }
  }

  @ViewBuilder private var offer: some View {
    let support = context.widget["supportAgent"]
    VStack(alignment: .leading) {
      Text(support == .null ? accountsText("web.answers.support.name") : support["name"].text).font(.headline)
      Text(accountsText("web.answers.support.providedBy")).font(.caption).foregroundStyle(.secondary)
      AccountsHint(text: accountsText("web.answers.support.body"))
    }
    Button(accountsText(action.busy ? "web.answers.support.adding" : "web.answers.support.add"), action: add)
      .disabled(action.busy)
    if let error = action.error { AccountsWarning(text: error) }
  }

  private func add() {
    let refusal: (Error) -> String = { error in
      accountsRefusal(error, [
        "AGENT_NAME_CONFLICT": "web.answers.support.nameConflict",
        "RESPONDER_EXISTS": "web.answers.support.responderExists"
      ], fallback: "web.answers.support.error")
    }
    action.run(refusal: refusal) {
      try await context.api.get(context.path + "/support", "POST", [:])
      try Task.checkCancellation()
      reload()
    }
  }
}

/// The folders an agent answers visitors from: the whole of what a public run may read.
struct AccountsWidgetFolders: View {
  let context: AccountsWidgetContext
  @State private var candidates: [ChatValue]?
  @State private var failed = false

  private var chosen: [ChatValue] { context.widget["answerSources"].items }
  private var manage: Bool { context.endpoint["canManageAgents"].yes }

  var body: some View {
    Section(accountsText("web.answers.folders")) {
      if chosen.isEmpty { AccountsWarning(text: accountsText("web.answers.foldersEmpty")) }
      ForEach(chosen, id: \.self) { source in
        HStack {
          Label(source["name"].text, systemImage: "folder")
          Spacer()
          if manage {
            Button {
              save(chosen.filter { $0["spaceId"].text != source["spaceId"].text })
            } label: {
              Image(systemName: "xmark.circle")
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(accountsText("web.answers.removeFolder", ["name": source["name"].text]))
          }
        }
      }
      if manage { adder }
      AccountsHint(text: accountsText("web.answers.foldersHelp") + " " + accountsText("web.answers.foldersWho"))
    }
    .task {
      guard manage else { return }
      do {
        candidates = try await context.api.get(context.path + "/folder-candidates")["spaces"].items
      } catch {
        failed = !Task.isCancelled
      }
    }
  }

  @ViewBuilder private var adder: some View {
    let held = chosen.map { $0["spaceId"].text }
    let options = (candidates ?? []).filter { !held.contains($0["spaceId"].text) }
    if failed {
      AccountsWarning(text: accountsText("web.answers.foldersError"))
    } else if candidates != nil && options.isEmpty && chosen.isEmpty {
      AccountsHint(text: accountsText("web.answers.noFolderCandidates"))
    } else if !options.isEmpty {
      Menu(accountsText("web.answers.addFolder")) {
        ForEach(options, id: \.self) { space in
          Button(space["name"].text) { save(chosen + [space]) }
        }
      }
      .accessibilityHint(accountsText("web.answers.chooseFolder"))
    }
  }

  private func save(_ sources: [ChatValue]) {
    // The whole folder, so the draft can name it; the editor sends its id.
    context.change(["answerSources": sources.map(accountsJSON)])
  }
}
