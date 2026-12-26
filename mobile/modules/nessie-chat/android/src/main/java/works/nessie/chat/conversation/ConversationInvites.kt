package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Agents a sent message named that are not in the room, so they will not answer until added. A person who may
 * manage the room's agents can add one and have it answer that message; anyone else is told whom to ask.
 */
@Composable
internal fun ConversationAgentInvites(
    session: PageSession, route: ConversationRoute, channel: JSONObject, draft: ConversationDraft,
) {
    if (draft.invites.isEmpty()) return
    val copy = session.copy
    val actions = rememberActions()
    var problems by remember(draft) { mutableStateOf(emptyMap<String, String>()) }
    val label = channel.conversationLabel()
    val canBind = channel.optBoolean("viewerCanManageAgents")
    fun dismiss(id: String) {
        draft.invites = draft.invites.filterNot { it.id == id }
        problems = problems - id
    }
    draft.invites.forEach { agent ->
        val name = agent.text("name")
        NessieInset {
            NessieText("@$name " + copy("isn’t in #%@ and won’t reply until added.", label))
            if (!canBind) NessieText(
                copy("Ask an organization admin to add %@ to #%@.", name, label),
                role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
            )
            problems[agent.id]?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            NessieButtonRow {
                if (canBind) NessieButton(
                    if (actions.busy == agent.id) copy("Inviting…") else copy("Add to #%@ & reply", label),
                    {
                        problems = problems - agent.id
                        actions.submitRecovering(agent.id, { error ->
                            problems = problems + (agent.id to copy.inviteRefusal(error))
                            ""
                        }) {
                            val body = JSONObject().put("channelId", route.channel)
                            agent.text("triggerMessageId").takeIf { it.isNotEmpty() }
                                ?.let { body.put("triggerMessageId", it) }
                            session.page("/api/v1/agents/${segment(agent.id)}/bindings", body)
                            dismiss(agent.id)
                        }
                    },
                    variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                    enabled = actions.busy == null,
                )
                NessieButton(copy("Dismiss"), { dismiss(agent.id) }, size = NessieButtonSize.Compact)
            }
        }
    }
}

private fun PageCopy.inviteRefusal(error: Exception): String {
    val failure = error as? PageFailure
    val reason = failure?.detail?.text("code")
    return invoke(when {
        failure?.code == "HTTP_403" && reason == "POLICY_DENIED" ->
            "Nessie’s policy does not allow this agent in this channel."
        failure?.code == "HTTP_403" && reason == "CHANNEL_SYSTEM_MANAGED" ->
            "Agents can’t be added to system conversations."
        failure?.code == "HTTP_404" && reason == "AGENT_NOT_FOUND" ->
            "This agent is no longer available in the selected team."
        else -> "Could not invite this agent. Please try again."
    })
}

/** A mention reaches people who are not in the room: say how the message should get to them. */
@Composable
internal fun ConversationAudienceSheet(
    session: PageSession, channel: JSONObject, pending: ConversationAudience, actions: PageActions,
    names: List<String>, close: () -> Unit, choose: (String) -> Unit,
) {
    val copy = session.copy
    val listed = android.icu.text.ListFormatter.getInstance(copy.locale).format(names)
    NessieSheet(copy("Message audience"), true, { if (actions.busy == null) close() },
        subtitle = copy("Outside #%@: %@", channel.conversationLabel(), listed)) {
        if (pending.request.optBoolean("requiresConfirmation") ||
            channel.optBoolean("mandatoryAnnouncements") && channel.optBoolean("viewerCanConfigureAnnouncements")
        ) {
            NessieText(copy("This post also alerts the team, except guests, as a channel announcement."))
        }
        NessieText(copy("How should this mention be delivered?"), role = NessieTextRole.LabelStrong)
        actions.error?.takeIf { it.isNotEmpty() }?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val choices = buildList {
            add(Triple("direct", "Post and send a direct message",
                "Post here and send each person just the message text in a direct message. Files stay here. " +
                    "Channel access stays the same."))
            if (pending.canInvite) add(Triple("invite", "Add to channel and post",
                "Add the mentioned people so they can read the channel history, then post here and notify them."))
            add(Triple("channel", "Post in channel only",
                "Post here without adding anyone or sending the people outside this channel a mention notification."))
        }
        choices.forEach { (choice, title, detail) ->
            NessieListRow(copy(title), subtitle = copy(detail), subtitleLines = 4,
                onClick = if (actions.busy == null) ({ choose(choice) }) else null)
        }
    }
}
