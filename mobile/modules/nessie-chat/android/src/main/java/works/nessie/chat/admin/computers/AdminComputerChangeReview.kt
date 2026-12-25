package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

private data class AdminComputerChangeData(
    val change: JSONObject,
    val revisions: List<JSONObject>,
    val agents: List<JSONObject>,
    val users: List<JSONObject>,
)

private data class AdminComputerChangeWords(
    val title: String,
    val description: String,
    val action: String,
    val reviewable: Boolean,
)

private suspend fun AdminSession.readChange(path: String): AdminComputerChangeData {
    val change = get(path)
    val access = adminComputerOptional { get(adminComputerPath(change.text("executorId"), "/access")) }
    val agents = adminComputerOptional { computerRows("/api/v1/agents?scope=all") }.orEmpty()
    val users = if (change.obj("change").text("kind") != "private_assignment") emptyList()
    else adminComputerOptional { computerRows("/api/v1/identity/users") }.orEmpty()
    return AdminComputerChangeData(change, access?.rows("descriptorRevisions").orEmpty(), agents, users)
}

private fun AdminSession.changeWords(data: AdminComputerChangeData): AdminComputerChangeWords {
    val terms = data.change.obj("change")
    val principal = terms.optJSONObject("assignment") ?: terms.obj("principal")
    val agentId = terms.text("agentId").ifEmpty { principal.text("agentId") }
    val agent = data.agents.firstOrNull { it.id == agentId }?.text("name").orEmpty()
    val person = data.users.firstOrNull { it.id == principal.text("userId") }?.text("displayName").orEmpty()
    val action = terms.text("action")
    return when {
        terms.text("kind") == "lifecycle" && action in setOf("pause", "resume", "revoke", "remove", "drain") -> {
            val title = adminText("executors.change.${action}.title")
            AdminComputerChangeWords(title, adminText("executors.change.${action}.description"), title, true)
        }
        terms.text("kind") == "descriptor_review" -> descriptorWords(terms.text("status") == "active")
        terms.text("kind") in setOf("agent_executor_access", "agent_executor_grant", "agent_operation_grant") ->
            grantWords(terms, agent)
        terms.text("kind") == "private_assignment" -> {
            val value = if (action == "set") terms.obj("assignment") else terms.obj("principal")
            assignmentWords(terms, if (value.text("principalKind") == "agent") agent else person)
        }
        terms.text("kind") == "standing_policy" -> standingWords(terms, agent)
        else -> AdminComputerChangeWords(
            adminText("executors.change.unknown.title"), adminText("executors.change.unknown.description"),
            adminText("executors.change.unknown.confirm"), false,
        )
    }
}

private fun AdminSession.descriptorWords(approve: Boolean) = if (approve) AdminComputerChangeWords(
    adminText("executors.change.descriptor.approveTitle"),
    adminText("executors.change.descriptor.approveDescription"),
    adminText("executors.change.descriptor.approve"), true,
) else AdminComputerChangeWords(
    adminText("executors.change.descriptor.disableTitle"),
    adminText("executors.change.descriptor.disableDescription"),
    adminText("executors.change.descriptor.disable"), true,
)

private fun AdminSession.grantWords(terms: JSONObject, agent: String): AdminComputerChangeWords {
    val allowed = terms.text("state") == "allowed"
    var description = adminText("executors.change.grant.missing")
    if (agent.isNotEmpty()) {
        description = if (allowed) adminText("executors.change.grant.allowed", "name" to agent)
        else adminText("executors.change.grant.removed", "name" to agent)
        val key = terms.text("operationKey")
        if (key.isNotEmpty()) {
            val operation = adminText("executors.operations.${key}")
            description += " " + adminText("executors.change.grant.permission", "operation" to operation)
        }
    }
    return AdminComputerChangeWords(
        if (allowed) adminText("executors.change.grant.addTitle")
        else adminText("executors.change.grant.removeTitle"),
        description,
        if (allowed) adminText("executors.change.access.allow") else adminText("executors.change.access.remove"),
        agent.isNotEmpty(),
    )
}

private fun AdminSession.assignmentWords(terms: JSONObject, name: String): AdminComputerChangeWords {
    val remove = terms.text("action") == "remove"
    val description = when {
        name.isEmpty() -> adminText("executors.change.assignment.missing")
        remove -> adminText("executors.change.assignment.lose", "name" to name)
        terms.obj("assignment").text("role") == "admin" ->
            adminText("executors.change.assignment.manage", "name" to name)
        else -> adminText("executors.change.assignment.use", "name" to name)
    }
    return AdminComputerChangeWords(
        if (remove) adminText("executors.change.assignment.removeTitle")
        else adminText("executors.change.assignment.changeTitle"),
        description,
        if (remove) adminText("executors.change.access.remove") else adminText("executors.change.access.allow"),
        name.isNotEmpty(),
    )
}

private fun AdminSession.standingWords(terms: JSONObject, agent: String): AdminComputerChangeWords {
    val labels = terms.obj("summary").strings("machineLabels").filter(String::isNotEmpty)
    val trigger = terms.obj("summary").text("triggerName")
    val machines = labels.joinToString(", ")
    val ready = agent.isNotEmpty() && trigger.isNotEmpty() && machines.isNotEmpty()
    return AdminComputerChangeWords(
        adminText("executors.change.standing.title"),
        if (ready) adminText(
            "executors.change.standing.description", "name" to agent, "trigger" to trigger, "machines" to machines,
        ) else adminText("executors.change.standing.missing"),
        adminText("executors.change.standing.allow"),
        ready,
    )
}

/**
 * One prepared change to a computer: what it does, what it grants and the person's own confirmation.
 * `done` hears the confirmed change's terms, or nothing when it was cancelled. The token stays in memory.
 */
@Composable
internal fun AdminComputerChangeReview(
    session: AdminSession,
    changeId: String,
    token: String,
    done: (JSONObject?) -> Unit,
) {
    val path = "/api/v1/executors/executor-access-changes/${segment(changeId)}"
    AdminComputerLoad(
        session, key = changeId, failure = session.adminText("executors.review.loadFailed"),
        load = { session.readChange(path) },
    ) { data ->
        val words = session.changeWords(data)
        val terms = data.change.obj("change")
        val kind = terms.text("kind")
        val named = if (kind != "descriptor_review") null
        else data.revisions.firstOrNull { it.optInt("revision") == terms.optInt("revision") }
        val whole = kind in setOf("agent_executor_access", "agent_executor_grant") && terms.text("state") == "allowed"
        val latest = data.revisions.maxByOrNull { it.optInt("revision") }
        val found = kind != "descriptor_review" || named != null
        val ready = !whole || latest?.text("reviewStatus") == "active"
        NessiePageHeader(words.title, subtitle = words.description)
        if (named != null) AdminComputerPermissionRows(session, named, false)
        if (whole && ready && latest != null) AdminComputerPermissionRows(session, latest, true)
        if (!found || !ready) NessiePageMargin {
            NessieNotice(session.adminText("executors.review.permissionsUnavailable"), tone = NessieTone.Danger)
        }
        AdminComputerConfirmation(
            session, path, data.change, token, words, words.reviewable && found && ready, done,
        )
    }
}

@Composable
private fun AdminComputerConfirmation(
    session: AdminSession,
    path: String,
    change: JSONObject,
    token: String,
    words: AdminComputerChangeWords,
    permitted: Boolean,
    done: (JSONObject?) -> Unit,
) {
    val actions = rememberActions()
    var password by remember { mutableStateOf("") }
    var challenge by remember { mutableStateOf(AdminComputerChallenge()) }
    var invalid by remember { mutableStateOf(false) }
    val fresh = change.optBoolean("requiresFreshVerification")
    val method = change.text("verificationMethod")
    val sso = fresh && method == "sso_code"
    val unavailable = fresh && method != "password" && !sso
    if (unavailable) NessiePageMargin {
        NessieNotice(session.adminText("executors.review.verificationUnsupported"), tone = NessieTone.Danger)
    }
    if (token.isEmpty()) {
        NessiePageMargin {
            NessieNotice(session.adminText("executors.review.missingAccess"), tone = NessieTone.Danger)
        }
        return
    }
    if (change.text("status") != "pending") return
    val possible = permitted && !unavailable
    fun send() {
        invalid = false
        actions.submit("send", session.adminText("executors.review.resendFailed")) {
            challenge = AdminComputerChallenge.from(
                session.post("$path/verification", JSONObject().put("confirmationToken", token)),
            )
        }
    }
    fun confirm() {
        invalid = sso && !challenge.complete
        if (invalid) return
        actions.submit("confirm", session.adminText("executors.review.confirmFailed")) {
            val body = JSONObject().put("confirmationToken", token)
            if (sso) body.put("ssoVerification", challenge.verification())
            else if (fresh) body.put("currentPassword", password)
            session.post("$path/confirm", body)
            password = ""
            challenge = AdminComputerChallenge()
            done(change.obj("change"))
        }
    }
    if (possible && fresh && !sso) NessiePageMargin {
        val label = session.adminText("executors.review.currentPassword")
        NessieFormField(label) { NessieTextField(password, { password = it }, label, isSecure = true) }
    }
    if (possible && sso) {
        if (challenge.started) AdminComputerCodeFields(session, challenge, { challenge = it }, ::send)
        else AdminComputerNote(session.adminText("executors.review.verifyDescription"))
    }
    val error = actions.error ?: if (invalid) session.adminText("executors.review.confirmFailed") else null
    error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    if (possible) {
        AdminComputerButton(
            if (sso && !challenge.started) session.adminText("executors.review.sendCode") else words.action,
            busy = actions.busy != null,
        ) { if (sso && !challenge.started) send() else confirm() }
    }
    AdminComputerButton(session.adminText("executors.review.cancelChange"), NessieButtonVariant.Secondary) {
        actions.submit("reject", session.adminText("executors.review.rejectFailed")) {
            session.post("$path/reject", JSONObject().put("confirmationToken", token))
            done(null)
        }
    }
}
