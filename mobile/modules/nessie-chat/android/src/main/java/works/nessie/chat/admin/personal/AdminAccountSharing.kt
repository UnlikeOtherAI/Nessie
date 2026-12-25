package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_SHARES_PATH = "/api/v1/comms/mailbox-shares"

private fun adminShareFailure(session: AdminSession, code: String): String = when (code) {
    "MESSAGE_NOT_RECEIVED" -> session.adminText("settingsConnections.mailShare.delivery")
    "ADDRESS_IN_USE" -> session.adminText("settingsConnections.mailShare.existing")
    "CHALLENGE_UNAVAILABLE" -> session.adminText("settingsConnections.mailShare.unavailable")
    "SEND_IN_PROGRESS" -> session.adminText("settingsConnections.mailShare.sendInProgress")
    "SIGN_IN_FAILED" -> session.adminText("settingsConnections.mailShare.loginFailed")
    "SHARE_EXPIRED" -> session.adminText("settingsConnections.mailShare.expired")
    "TEAM_MEMBERSHIP_REQUIRED" -> session.adminText("settingsConnections.mailShare.membershipRequired")
    else -> session.adminText("settingsConnections.mailShare.failed")
}

/** Offering a private mailbox to the team, when the person may. */
@Composable
internal fun AdminAccountShare(session: AdminSession, facts: AdminAccountFacts, openPermissions: () -> Unit) {
    val actions = rememberActions()
    var sharing by remember { mutableStateOf(false) }
    var asked by remember { mutableStateOf(false) }

    AdminPersonalLoad(
        session, "admin-shares-${facts.id}", actions.version,
        load = { session.get(ADMIN_SHARES_PATH) },
    ) { data ->
        val team = data.text("teamName")
        if (team.isNotEmpty() && data.optBoolean("canApprove")) {
            val launch = session.adminText("settingsConnections.mailShare.start", "team" to team)
            AdminPersonalButtons {
                NessieButton(launch, { sharing = true }, icon = NessieIconName.Users)
            }
            LaunchedEffect(Unit) {
                if (!asked) {
                    asked = true
                    if (session.query["reviewChannel"] == "team") sharing = true
                }
            }
            val source = if (facts.google) "gmail" else "mailbox"
            val pending = data.rows("requests").firstOrNull {
                it.optBoolean("own") && it.text("sourceKind") == source &&
                    it.text("sourceId") == facts.recordId
            }
            NessieSheet(launch, sharing, { sharing = false }, size = NessieSheetSize.Large) {
                AdminShareReview(
                    session, if (facts.google) "google" else "mailbox", facts.recordId, team, pending,
                    permissions = {
                        sharing = false
                        openPermissions()
                    },
                    changed = { actions.refresh() },
                    close = { sharing = false })
            }
        }
    }
}

/** What sharing does, what is still needed, and the one next step. */
@Composable
private fun AdminShareReview(
    session: AdminSession, kind: String, sourceId: String, team: String, pending: JSONObject?,
    permissions: () -> Unit, changed: () -> Unit, close: () -> Unit,
) {
    val host = LocalClientsAccountAuthorization.current
    val actions = rememberActions()
    var password by remember { mutableStateOf("") }

    fun show(channelId: String) {
        close()
        session.open("/comms/accounts/" + segment(channelId))
    }

    fun needsPassword(checked: JSONObject): Boolean =
        checked.text("endpointId").isEmpty() && kind == "mailbox" && pending == null

    suspend fun publish(checked: JSONObject) {
        val result = if (kind == "google") {
            val body = JSONObject().put("teamId", checked.text("teamId")).put("address", checked.text("address"))
                .put("revision", checked.optInt("revision")).put("shareExistingAndFutureMail", true)
            session.post("$ADMIN_SHARES_PATH/google/${segment(sourceId)}", body)
        } else {
            session.post("$ADMIN_SHARES_PATH/${segment(pending?.id.orEmpty())}/approve")
        }
        if (result.text("endpointId").isNotEmpty()) show(result.text("endpointId"))
    }

    suspend fun advance(checked: JSONObject) {
        if (kind == "google" && !checked.optBoolean("canShare")) {
            val consent = checked.optJSONArray("consent")
            if (host != null) {
                adminAuthorizeConsent(
                    session, host, "google",
                    (0 until (consent?.length() ?: 0)).map { consent?.optString(it).orEmpty() },
                    connectionId = sourceId, loginHint = checked.text("address"))
            }
        } else if (needsPassword(checked)) {
            val body = JSONObject().put("id", sourceId).put("kind", "mailbox").put("password", password)
                .put("shareExistingAndFutureMail", true)
            session.post(ADMIN_SHARES_PATH, body)
            password = ""
            changed()
        } else if (pending != null && !pending.optBoolean("verified")) {
            session.post("$ADMIN_SHARES_PATH/${segment(pending.id)}/verify")
            changed()
        } else {
            publish(checked)
        }
    }

    fun confirm(checked: JSONObject) {
        val channel = checked.text("endpointId")
        if (channel.isNotEmpty()) {
            show(channel)
            return
        }
        val consent = checked.optJSONArray("consent")
        if (kind == "google" && !checked.optBoolean("canShare") && (consent?.length() ?: 0) == 0) {
            permissions()
            return
        }
        actions.submitRecovering("confirm", { adminShareFailure(session, it.serverCode) }) {
            advance(checked)
            actions.refresh()
        }
    }

    /** Leaving a half-done share withdraws it. */
    fun cancel() {
        password = ""
        if (pending == null) {
            close()
            return
        }
        actions.adminSave(
            session, failure = session.adminText("settingsConnections.mailShare.failed"), reload = false,
        ) {
            session.post("$ADMIN_SHARES_PATH/${segment(pending.id)}/cancel")
            changed()
            close()
        }
    }

    AdminPersonalLoad(
        session, "admin-share-review-$sourceId", actions.version,
        load = { session.get("$ADMIN_SHARES_PATH/$kind/${segment(sourceId)}") },
        failure = session.adminText("settingsConnections.mailShare.failed"),
    ) { checked ->
        NessieSectionHeader(
            session.adminText(
                "settingsConnections.mailShare.title", "team" to team, "address" to checked.text("address")))
        AdminShareExplanation(session, kind, team, pending, checked)
        if (needsPassword(checked)) {
            val label = session.adminText("settingsConnections.mailShare.password")
            AdminPersonalField(label) {
                NessieTextField(password, { password = it }, label, isSecure = true)
            }
        }
        AdminPersonalButtons {
            NessieButton(
                adminShareAction(session, kind, team, pending, checked, needsPassword(checked)),
                { confirm(checked) }, variant = NessieButtonVariant.Primary,
                isLoading = actions.busy == "confirm",
                enabled = !needsPassword(checked) || password.isNotEmpty())
        }
    }
    AdminPersonalProblem(actions.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.mailboxTransfer.cancel"), { cancel() },
            enabled = actions.busy == null)
    }
}

private fun adminShareAction(
    session: AdminSession, kind: String, team: String, pending: JSONObject?, checked: JSONObject,
    needsPassword: Boolean,
): String {
    if (checked.text("endpointId").isNotEmpty()) {
        return session.adminText("settingsConnections.mailShare.openChannel")
    }
    if (kind == "google" && !checked.optBoolean("canShare")) {
        return if ((checked.optJSONArray("consent")?.length() ?: 0) == 0) {
            session.adminText("settingsConnections.mailShare.permissions")
        } else {
            session.adminText("settingsConnections.mailShare.googleConsent")
        }
    }
    if (needsPassword) return session.adminText("settingsConnections.mailShare.verifyStart")
    if (pending != null && !pending.optBoolean("verified")) {
        return session.adminText("settingsConnections.mailShare.check")
    }
    return session.adminText("settingsConnections.mailShare.enable", "team" to team)
}

@Composable
private fun AdminShareExplanation(
    session: AdminSession, kind: String, team: String, pending: JSONObject?, checked: JSONObject,
) {
    val address = checked.text("address")
    if (checked.text("endpointId").isNotEmpty()) {
        NessiePageMargin {
            NessieNotice(
                session.adminText(
                    "settingsConnections.mailShare.alreadyShared", "address" to address, "team" to team))
        }
        return
    }
    AdminPersonalHint(
        session.adminText("settingsConnections.mailShare.audience", "address" to address, "team" to team))
    NessiePageMargin {
        NessieNotice(
            session.adminText("settingsConnections.mailShare.retention") + " " +
                session.adminText("settingsConnections.mailShare.oneWay"),
            tone = NessieTone.Warning)
    }
    if (kind == "google") {
        AdminPersonalHint(session.adminText("settingsConnections.mailShare.googleScope"))
    }
    if (pending != null && !pending.optBoolean("verified")) {
        NessiePageMargin {
            NessieNotice(session.adminText("settingsConnections.mailShare.sent", "address" to address))
        }
    }
}
