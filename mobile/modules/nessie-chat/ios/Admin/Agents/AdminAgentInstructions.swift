import NessieUI
import SwiftUI

/// What an agent is told, and what its instruction files need before anybody can write them again.
struct AdminAgentInstructions: View {
  private struct Choice {
    let label: String
    let body: [String: Any]
  }

  let session: AdminSession
  let agent: AdminAgentRecord
  @ObservedObject var form: AdminAgentForm
  @ObservedObject var files: AdminAgentFiles
  let writable: Bool
  @StateObject private var actions = AdminAgentActions()
  @State private var choice: Choice?

  private var core: ChatValue { files.documents["core"] }
  private var space: ChatValue { files.documents["space"] }
  private var pending: [ChatValue] { core["state"].text == "draft_pending" ? core["files"].items : [] }

  private func isPending(_ role: String) -> Bool { pending.contains { $0["role"].text == role } }

  var body: some View {
    if writable { AdminAgentIdentityFields(form: form) }
    if !agent.builtIn, space != .null, !space["canRead"].yes {
      AdminAgentNote(adminText("agentPage.instructions.noDocumentAccess"))
    } else if core["state"].text == "restore_required", !files.failed {
      restoring
    } else if !form.instructionsReadable {
      AdminAgentNote(adminText("agentPage.instructions.loadError"), tone: .danger) {
        NessieButton(adminText("agentPage.instructions.retry"), size: .compact) {
          Task { await files.readDocuments() }
        }
      }
    } else {
      if space["canRead"].yes {
        ForEach(pending, id: \.agentPageID) { waiting($0) }
        if let refusal = actions.refusal {
          AdminAgentNote(words(refusal), tone: .danger, onDismiss: { actions.clear() })
        }
      }
      if core["state"].text == "long" || core["long"].yes {
        AdminAgentNote(adminText("agentPage.instructions.longAdvice"))
      }
      AdminAgentBehaviourFields(
        form: form, readOnly: !writable, instructionsLocked: isPending("identity"),
        styleLocked: isPending("working_rules")
      )
      .nessieConfirm(
        choice?.label ?? "", isPresented: $choice.adminAgentShown(),
        confirmTitle: adminText("agentPage.instructions.confirmChoice"), cancelTitle: adminText("common.cancel"),
        destructive: false
      ) {
        if let choice { decide(choice) }
      }
    }
  }

  private func words(_ refusal: ChatFailure) -> String {
    switch refusal.status {
    case 403: return adminText("common.forms.forbidden")
    case 409: return adminText("agentPage.instructions.changed")
    default: return adminText("common.forms.actionFailed")
    }
  }

  /// A required file somebody archived, which its manager can bring back.
  @ViewBuilder private var restoring: some View {
    let allowed = core["canRestore"].yes
    let busy = actions.busy != nil
    NessieSection(
      adminText("agentPage.instructions.restoreTitle"),
      footer: adminText("agentPage.instructions.restoreDescription")
    ) {
      ForEach(core["files"].items, id: \.agentPageID) { file in
        NessieListRow(
          file["filename"].text,
          subtitle: !allowed ? adminText("agentPage.instructions.restoreOwner")
            : busy ? adminText("agentPage.instructions.restoring") : adminText("agentPage.instructions.restoreFile"),
          leading: .icon(.undo), action: allowed && !busy ? { restore(file) } : nil)
      }
    }
    if actions.problem != nil {
      AdminAgentNote(
        adminText("agentPage.instructions.restoreFailed"), tone: .danger, onDismiss: { actions.clear() })
    }
  }

  private func restore(_ file: ChatValue) {
    let body: [String: Any] = [
      "role": file["role"].text, "pageId": file["pageId"].text,
      "expectedPublishedVersionId": file["versionId"].text,
    ]
    actions.run("restore", session) {
      try await session.post(AdminAgentPath.agent(agent.id, "/core-documents/restore"), body)
      await files.readDocuments()
    }
  }

  /// A newer draft of a file, and the two things that can become of it.
  @ViewBuilder private func waiting(_ file: ChatValue) -> some View {
    let page = file["pageId"].text
    let draft = file["draft"]
    let allowed = core["canEdit"].yes && writable
    let name = file["role"].text == "identity" ? "AGENTS.md" : "personality.md"
    let version = String(draft["versionNumber"].count)
    AdminAgentNote(
      adminText(
        "agentPage.instructions.published",
        ["file": name, "version": String(file["publishedVersionNumber"].count)]),
      tone: .warning
    ) {
      if draft == .null || !allowed {
        Text(adminText("agentPage.instructions.draftOwner")).nessieText(.label, .inkMuted)
      }
    }
    if draft != .null {
      let written = ["version": version, "date": AdminAgentWords.date(draft["createdAt"].text)]
      let address = AdminAgentPath.query(
        "/knowledge-base/spaces/" + AdminAgentPath.part(space.id) + "/items/" + AdminAgentPath.part(page),
        [("versionId", draft["versionId"].text), ("draftRevision", String(draft["draftRevision"].count))])
      NessieSection {
        NessieListRow(
          adminText("agentPage.instructions.openDraft"),
          subtitle: draft["authorType"].text == "user"
            ? adminText("agentPage.instructions.userDraft", written)
            : adminText("agentPage.instructions.agentDraft", written),
          leading: .icon(.document), accessory: .chevron
        ) { session.open(address) }
      }
      if allowed {
        decision(file, "publish_draft", adminText("agentPage.instructions.useDraft", ["version": version]))
        decision(file, "keep_published", adminText("agentPage.instructions.keepPublished"))
      }
    }
  }

  private func decision(_ file: ChatValue, _ action: String, _ label: String) -> some View {
    let body: [String: Any] = [
      "role": file["role"].text, "pageId": file["pageId"].text, "action": action,
      "expectedPublishedVersionId": file["expectedPublishedVersionId"].text,
      "expectedLatestVersionId": file["draft"]["versionId"].text,
      "expectedDraftRevision": file["draft"]["draftRevision"].count,
    ]
    return AdminAgentButton(label, enabled: actions.busy == nil) {
      choice = Choice(label: label, body: body)
    }
  }

  private func decide(_ choice: Choice) {
    actions.run("reconcile", session) {
      try await session.post(AdminAgentPath.agent(agent.id, "/core-documents/reconcile"), choice.body)
      await files.readDocuments()
    }
  }
}

extension ChatValue {
  /// What one of an agent's instruction files is known by.
  var agentPageID: String { self["pageId"].text }
}

/// The files an agent works from and the model its reader pays for, read before its page can be drawn.
@MainActor final class AdminAgentFiles: ObservableObject {
  let session: AdminSession
  let agent: AdminAgentRecord
  @Published private(set) var documents: ChatValue = .null
  @Published private(set) var failed = false
  @Published private(set) var funding: ChatValue = .null
  @Published private(set) var settled = false

  init(session: AdminSession, agent: AdminAgentRecord) {
    self.session = session
    self.agent = agent
  }

  /// Everybody may choose the model for their own conversations, also of an agent they may not change.
  var modelOnly: Bool { agent.builtIn || !agent.canEdit(session.viewer) }

  /// A built-in agent's instructions come with its record. The others' are in documents that must be readable.
  var readable: Bool {
    agent.builtIn
      || !failed && documents["space"]["canRead"] != .flag(false) && documents["coreDocuments"] != .null
  }

  func load() async {
    guard !settled else { return }
    async let papers: Void = readDocuments()
    async let money: Void = readFunding()
    _ = await (papers, money)
    if !Task.isCancelled { settled = true }
  }

  func readDocuments() async {
    guard !agent.builtIn else { return }
    do {
      let next = try await session.get(AdminAgentPath.agent(agent.id, "/docs"))
      documents = next
      failed = false
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }

  private func readFunding() async {
    guard modelOnly else { return }
    funding = (try? await session.get(AdminAgentForm.fundingPath(agent))) ?? .null
  }
}
