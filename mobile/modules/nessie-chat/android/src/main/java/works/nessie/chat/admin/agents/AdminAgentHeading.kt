package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** Who the agent is and what may be done with it from any of its sections. */
@Composable
internal fun AdminAgentHeading(
    session: AdminSession, agent: AdminAgentRecord, canEdit: Boolean, ask: (() -> Unit)?, picture: (() -> Unit)?,
) {
    val actions = rememberAdminAgentActions(session)
    val owner = if (agent.builtIn) session.adminText("agentPage.builtIn.provided")
    else agentOwnership(agent.value, session.viewer.userId, session.page.copy)
    val copying = actions.busy == "copy"
    NessieSection {
        AdminAgentRow(
            session, agent.name, attachment = agent.picture(session.viewer),
            subtitle = agentJoined(
                agent.role, agent.status(session), owner,
                if (canEdit || agent.builtIn) null else session.adminText("agentPage.about.askManager"),
            ),
            subtitleLines = 6, accessory = if (picture == null) null else NessieRowAccessory.Chevron,
            onClick = picture,
        )
        if (ask != null) NessieListRow(
            session.adminText("agents.designer.assistant"),
            leading = NessieRowLeading.Icon(NessieIconName.Sparkles), accessory = NessieRowAccessory.Chevron,
            onClick = ask,
        )
        if (!canEdit && !agent.builtIn && !agent.isPrivate) NessieListRow(
            if (copying) session.adminText("agentPage.header.copying")
            else session.adminText("agentPage.header.createCopy"),
            leading = NessieRowLeading.Icon(NessieIconName.Copy),
            onClick = if (actions.busy != null) null else ({
                actions.run("copy", session.adminText("agentPage.header.copyFailed")) {
                    val copy = session.post(AdminAgentPath.agent(agent.id, "/clone"))
                    session.open("/admin/agents/" + segment(copy.id))
                }
            }),
        )
    }
    if (canEdit) Publishing(session, agent.id)
    if (!agent.builtIn) Running(session, agent.id)
    AdminAgentProblem(actions)
    if (!agent.builtIn || agent.value.optBoolean("dmAddressable")) {
        AdminAgentButton(
            session.adminText("agentPage.header.openConversation"), icon = NessieIconName.Message,
            variant = NessieButtonVariant.Primary, busy = actions.busy == "conversation",
            enabled = actions.busy == null,
        ) {
            actions.run("conversation", session.adminText("agentPage.header.openConversationFailed")) {
                openAdminAgent(agent, session)
            }
        }
    }
}

/** Publishing starts on the agent. A reason it cannot be published is said on the row. */
@Composable
private fun Publishing(session: AdminSession, agentId: String) {
    AdminAgentLoad(session, AdminAgentPath.agent(agentId, "/store"), quiet = true) { answer ->
        val data = answer.obj("data")
        val refused = if (data.optBoolean("publishable")) null
        else AdminAgentStoreWords.unpublishable(session, data.text("notPublishableReason"))
        NessieSection {
            NessieListRow(
                session.adminText("agentStore.doorway.publish"), subtitle = refused,
                leading = NessieRowLeading.Icon(NessieIconName.AgentStore),
                accessory = if (refused == null) NessieRowAccessory.Chevron else null, subtitleLines = 4,
                onClick = if (refused != null) null
                else ({ session.open("/admin/agents/" + segment(agentId) + "/publish") }),
            )
        }
    }
}

/** What the agent is doing this moment, and the way to stop it. */
@Composable
private fun Running(session: AdminSession, agentId: String) {
    val actions = rememberAdminAgentActions(session)
    AdminAgentLoad(
        session, AdminAgentPath.agent(agentId, "/status"), actions.version, poll = 10, quiet = true,
    ) { answer ->
        val run = answer.obj("data").text("currentRunId")
        val tool = answer.obj("data").text("currentToolName")
        val stopping = actions.busy != null
        if (run.isNotEmpty()) AdminAgentStack {
            if (tool.isNotEmpty()) AdminAgentLine(session.adminText("agentPage.status.using", "tool" to tool))
            AdminAgentButton(
                if (stopping) session.adminText("common.runStop.stopping")
                else session.adminText("common.runStop.stop"),
                icon = NessieIconName.Stop, busy = stopping,
            ) {
                actions.run("stop") {
                    session.post("/api/v1/agents/runs/" + segment(run) + "/cancel")
                    actions.refresh()
                }
            }
            if (actions.problem != null) {
                AdminAgentNote(
                    session.adminText("common.runStop.failed"), tone = NessieTone.Danger,
                    onDismiss = { actions.clear() },
                )
            }
        }
    }
}
