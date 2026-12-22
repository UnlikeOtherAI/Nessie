package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * A new project's first step: the interview its lead agent runs, which ends in a brief, a decision log
 * and an architecture in Docs (docs/standards/project-kickoff.md). The server offers it only while the
 * project has no brief and only when starting it would work, so there is no disabled state to explain.
 */
@Composable
internal fun ProjectKickoffCard(
    session: PageSession, projectId: String, readiness: JSONObject, actions: PageActions,
) {
    val kickoff = readiness.obj("kickoff")
    val started = kickoff.obj("started")
    val isStarted = started.text("threadId").isNotEmpty()
    NessieCard {
        NessieCardHeader(session.proj("kickoff.title"))
        NessieText(
            session.proj(
                if (isStarted) "kickoff.startedDescription" else "kickoff.description",
                "agent" to kickoff.text("agentName"),
            ),
            color = NessieColorRole.InkMuted,
        )
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        NessieButtonRow {
            NessieButton(
                session.proj(if (isStarted) "kickoff.continue" else "kickoff.start"),
                onClick = {
                    if (isStarted) {
                        session.open(conversationPath(started.text("channelId"), started.text("threadId")))
                    } else {
                        actions.submit("kickoff", session.proj("kickoff.failed")) {
                            session.open(session.startKickoff(projectId, kickoff))
                            actions.refresh()
                        }
                    }
                },
                variant = NessieButtonVariant.Primary,
                isLoading = actions.busy == "kickoff",
                enabled = actions.busy == null,
            )
            if (readiness.optBoolean("canManage")) {
                NessieButton(
                    session.proj("qualityReadiness.notNeeded"),
                    onClick = {
                        actions.submit("dismiss-kickoff", session.proj("qualityReadiness.updateFailed")) {
                            session.exchange(
                                "/api/v1/tasks/projects/${segment(projectId)}/quality-readiness", "PUT",
                                JSONObject().put("dismissCheckId", "project_brief"),
                            )
                            actions.refresh()
                        }
                    },
                    variant = NessieButtonVariant.Plain,
                    isLoading = actions.busy == "dismiss-kickoff",
                    enabled = actions.busy == null,
                )
            }
        }
    }
}

private fun conversationPath(channel: String, thread: String) =
    "/channels/${segment(channel)}/threads/${segment(thread)}"

/**
 * The opening message is the person's own, through the door every first message takes. Its key carries
 * everything the message depends on, as on the web, so pressing twice opens one conversation.
 */
private suspend fun PageSession.startKickoff(projectId: String, kickoff: JSONObject): String {
    val channel = kickoff.text("channelId")
    val agent = "/api/v1/agents/${segment(kickoff.text("agentId"))}"
    if (kickoff.optBoolean("needsJoin")) post("/api/v1/messaging/channels/${segment(channel)}/join", JSONObject())
    if (kickoff.optBoolean("needsBinding")) post("$agent/bindings", JSONObject().put("channelId", channel))
    val result = post(
        "$agent/conversations",
        JSONObject()
            .put("channelId", channel)
            .put("clientMessageId", "project-kickoff:$projectId:${copy.locale.toLanguageTag()}:$channel")
            .put("message", proj("kickoff.message"))
            .put("title", proj("kickoff.conversationTitle")),
    )
    val thread = result.obj("conversation").id
    if (thread.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
    return conversationPath(channel, thread)
}

/**
 * What waits for a person: a stopped automation, an offline computer, an approval, and a ticket that
 * stopped moving with the reason (docs/standards/ticket-stalls.md). Absent while nothing does.
 */
@Composable
internal fun ProjectNeedsActionSection(session: PageSession, items: List<JSONObject>) {
    if (items.isEmpty()) return
    NessieSection(title = session.proj("operationalSignals.needsAction.title")) {
        items.forEach { item ->
            val stall = item.text("reason")
            val reason = if (stall.isEmpty()) "kinds.${item.text("kind")}" else "stalls.$stall"
            NessieListRow(
                item.text("title"),
                subtitle = projDetails(
                    session.proj("operationalSignals.needsAction.$reason"), item.text("detail"),
                ),
                meta = session.projAge(item.text("since")),
                leading = NessieRowLeading.Dot(
                    if (item.text("tone") == "stopped") NessieTone.Danger else NessieTone.Warning,
                ),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(item.text("href")) },
            )
        }
    }
}

/** How long ago, in the web's short form: "now", "5h", "3d". */
internal fun PageSession.projAge(value: String, now: Long = System.currentTimeMillis()): String? {
    val since = parseTime(value)?.time ?: return null
    val hours = ((now - since).coerceAtLeast(0) / 3_600_000).toInt()
    val days = hours / 24
    return when {
        hours < 1 -> proj("navigation.meta.ageNow")
        hours < 24 -> projCount("navigation.meta.ageHours", hours)
        days < 7 -> projCount("navigation.meta.ageDays", days)
        days < 364 -> projCount("navigation.meta.ageWeeks", days / 7)
        else -> projCount("navigation.meta.ageYears", (days / 365).coerceAtLeast(1))
    }
}
