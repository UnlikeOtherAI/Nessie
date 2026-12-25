package works.nessie.chat

import works.nessie.ui.NessieTone

/**
 * Who answers a mailbox's new email ahead of this agent, and the one change that hands it over
 * (`email-inbox-handover.ts`, `useInboxAnswer`).
 */
internal class AutoInbox(
    private val account: AutoValue, private val agentId: String, private val agentName: String, private val role: Role,
) {
    enum class Role { Reader, Watch, Clients }

    private val incoming = account["incomingMailActions"]
    private val folder = incoming["inboxFolderAction"].text
    private val usual = incoming["defaultAction"].text
    val path = "/api/v1/identity/accounts/" + segment(AutoEmailForm.routeId(account)) + "/mail-automation"

    /** The agent, or `none`, that keeps this one from the inbox. Null: nothing stands in the way. */
    val handover: String? = if (role == Role.Reader) {
        when {
            folder != "inherit" && folder != agentId -> folder
            usual != "none" && usual != agentId -> usual
            else -> null
        }
    } else {
        val action = incoming["inboxEffectiveAction"].text
        val own = role == Role.Clients && action == agentId && !incoming["inboxReaderHasTrigger"].yes
        action.takeIf { it != "none" && !own }
    }

    private fun next(routing: AutoValue): AutoValue {
        val inbox = incoming["inboxFolderId"].text.ifEmpty { "INBOX" }
        var folders = routing["folderActions"]
        var body = AutoValue.of(routing.fields.filterKeys { it == "defaultAction" || it == "inboxAgentIds" })
        if (role == Role.Reader) {
            if (usual != "none" && usual != agentId) body = body.setting("defaultAction", agentId)
            if (folder != "inherit" && folder != agentId) folders = folders.setting(inbox, null)
        } else {
            folders = folders.setting(inbox, "none")
        }
        return body.setting("folderActions", if (folders.isNull) autoObject() else folders)
    }

    fun items(lines: AutoLines, routing: AutoQuery, work: AutoWork, done: suspend () -> Unit): Unit = with(lines) {
        val primary = account["clientsResponder"]
        // Another Clients responder is never replaced from here: that choice lives with the Clients roles.
        if (role == Role.Clients && primary["agentId"].text.isNotEmpty() && primary["agentId"].text != agentId) {
            notice("primary", adminText("triggers.emailReceived.answeredBy", "name" to primary["name"].text))
            return@with button("roles", adminText("triggers.emailReceived.clientsRoles")) {
                session.open("/comms/accounts/" + segment(account["clientsEndpointId"].text))
            }
        }
        val blocker = handover ?: return@with
        val current = routing.value(path)
        val known = current?.get("agents")?.items?.firstOrNull { it.id == blocker }?.get("name")?.text
        val reader = account["currentReader"].let { if (it["agentId"].text == blocker) it["name"].text else "" }
        val name = Auto.filled(known) ?: reader.ifEmpty { adminText("triggers.emailReceived.anotherAgent") }
        notice("handover", if (blocker == "none") adminText("triggers.emailReceived.inboxOff")
            else adminText("triggers.emailReceived.answeredBy", "name" to name))
        if (current != null && current["canManage"].yes) {
            button("hand-over", adminText("triggers.emailReceived.answerInstead", "name" to agentName),
                disabled = work.busy) {
                work.run("hand-over", session, adminText("triggers.errors.saveFailed")) {
                    routing.replace(session.autoSend("PUT", path, next(current)))
                    done()
                }
            }
        }
        work.error?.let { notice("handover-error", it, NessieTone.Danger) }
    }
}
