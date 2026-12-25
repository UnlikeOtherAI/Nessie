package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** What an agent is, what it needs, and everything it was set up with. */
@Composable
internal fun AdminAgentAbout(form: AdminAgentForm, files: AdminAgentFiles, open: (AdminAgentSection) -> Unit) {
    val session = files.session
    val agent = files.agent
    var choosing by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    val readOnly = agent.builtIn || !agent.canEdit(session.viewer)
    // An organisation's administrators also choose the voice the Personal Assistant answers the telephone with.
    val voiceReadOnly = readOnly && !(agent.builtIn && agent.isAssistant && session.viewer.isOwnerOrAdmin)
    AdminAgentModelAttention(form, canChoose = true) { choosing = true }
    if (agent.builtIn) AdminAgentNote(builtInWords(session, agent)) else AdminAgentAttention(session, agent, open)
    AdminAgentInstructions(form, files, writable = !readOnly)
    NessieSectionHeader(session.adminText("agentPage.config.model"))
    if (!readOnly && form.save.removesComputerModel) SharedModel(form)
    AdminAgentModelFields(form, readOnly, choosing, { choosing = it }, more, { more = it })
    if (more) AdminAgentPhoneVoice(session, agent.id, voiceReadOnly)
    if (!agent.builtIn) AdminAgentPlaces(session, agent, open)
}

private fun builtInWords(session: AdminSession, agent: AdminAgentRecord): String {
    val home = agent.value.optBoolean("dmAddressable") &&
        agent.value.text("delegationMode") == "act_as_requesting_user"
    return agentJoined(
        session.adminText("agentPage.builtIn.description"),
        if (home) session.adminText("agentPage.builtIn.homeConversation") else null,
        if (agent.isAssistant) session.adminText("agentPage.builtIn.personalAppearance") else null,
        separator = " ",
    )
}

@Composable
private fun SharedModel(form: AdminAgentForm) {
    val session = form.session
    val actions = rememberAdminAgentActions(session)
    var removing by remember { mutableStateOf(false) }
    NessieSection {
        NessieListRow(
            session.adminText("settingsConnections.localInference.teamShare.remove"),
            subtitle = session.adminText("settingsConnections.localInference.teamShare.warning"),
            leading = NessieRowLeading.Icon(NessieIconName.Computer), destructive = true, subtitleLines = 4,
            onClick = { removing = true },
        )
    }
    if (actions.problem != null) {
        AdminAgentNote(
            session.adminText("settingsConnections.localInference.teamShare.error"), tone = NessieTone.Danger,
            onDismiss = { actions.clear() },
        )
    }
    NessieConfirm(
        isPresented = removing, title = session.adminText("settingsConnections.localInference.teamShare.remove"),
        message = session.adminText("settingsConnections.localInference.teamShare.stops"),
        confirmTitle = session.adminText("settingsConnections.localInference.teamShare.confirm"),
        cancelTitle = session.adminText("settingsConnections.localInference.teamShare.cancel"),
        onConfirm = { actions.run("remove") { form.save.removeComputerModel() } }, onDismiss = { removing = false },
    )
}
