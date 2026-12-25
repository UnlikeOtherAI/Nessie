import NessieUI
import SwiftUI

/// What an agent is, what it needs, and everything it was set up with.
struct AdminAgentAbout: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  @ObservedObject var form: AdminAgentForm
  @ObservedObject var files: AdminAgentFiles
  let open: (AdminAgentSection) -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var choosing = false
  @State private var more = false
  @State private var removing = false

  private var readOnly: Bool { agent.builtIn || !agent.canEdit(session.viewer) }
  /// An organisation's administrators also choose the voice the Personal Assistant answers the telephone with.
  private var voiceReadOnly: Bool {
    readOnly && !(agent.builtIn && agent.isAssistant && session.viewer.isOwnerOrAdmin)
  }

  private var builtInWords: String {
    let home = agent.value["dmAddressable"].yes
      && agent.value["delegationMode"].text == "act_as_requesting_user"
    return AdminAgentWords.joined(
      [
        adminText("agentPage.builtIn.description"),
        home ? adminText("agentPage.builtIn.homeConversation") : nil,
        agent.isAssistant ? adminText("agentPage.builtIn.personalAppearance") : nil,
      ], " ")
  }

  var body: some View {
    AdminAgentModelAttention(form: form, canChoose: true) { choosing = true }
    if agent.builtIn {
      AdminAgentNote(builtInWords)
    } else {
      AdminAgentAttention(session: session, agent: agent, open: open)
    }
    AdminAgentInstructions(session: session, agent: agent, form: form, files: files, writable: !readOnly)
    NessieSectionHeader(adminText("agentPage.config.model"))
    if !readOnly, form.removesComputerModel { sharedModel }
    AdminAgentModelFields(session: session, form: form, readOnly: readOnly, choosing: $choosing, more: $more)
    if more { AdminAgentPhoneVoice(session: session, agentID: agent.id, readOnly: voiceReadOnly) }
    if !agent.builtIn { AdminAgentPlaces(session: session, agent: agent, open: open) }
  }

  @ViewBuilder private var sharedModel: some View {
    NessieSection {
      NessieListRow(
        adminText("settingsConnections.localInference.teamShare.remove"),
        subtitle: adminText("settingsConnections.localInference.teamShare.warning"), leading: .icon(.computer),
        destructive: true, subtitleLines: 4
      ) { removing = true }
    }
    .nessieConfirm(
      adminText("settingsConnections.localInference.teamShare.remove"), isPresented: $removing,
      message: adminText("settingsConnections.localInference.teamShare.stops"),
      confirmTitle: adminText("settingsConnections.localInference.teamShare.confirm"),
      cancelTitle: adminText("settingsConnections.localInference.teamShare.cancel")
    ) {
      actions.run("remove", session) { try await form.removeComputerModel() }
    }
    if actions.problem != nil {
      AdminAgentNote(
        adminText("settingsConnections.localInference.teamShare.error"), tone: .danger,
        onDismiss: { actions.clear() })
    }
  }
}
