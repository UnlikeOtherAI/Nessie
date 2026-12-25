package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val PUSH = "/api/v1/billing-platform/platform/push/"
private const val CREDENTIAL_BYTES = 1024L * 1024

/** The credentials this installation sends phone notifications with. A stored key is never shown again. */
@Composable
internal fun AdvancedPushScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    AdminScreen(session.page, session.adminText("settings.push.title"), onRefresh = { actions.refresh() }) {
        AdvancedRead(
            session, "push", session.adminText("common.forms.actionFailed"), version = actions.version,
            load = { session.get(PUSH + "status") },
        ) { status ->
            listOf("apns", "fcm").forEach { provider ->
                key(provider) { PushProvider(session, provider, status.obj(provider)) { actions.refresh() } }
            }
        }
    }
}

@Composable
private fun PushProvider(session: AdminSession, provider: String, credential: JSONObject, changed: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var editing by remember { mutableStateOf(false) }
    val apple = provider == "apns"
    val configured = credential.optBoolean("configured")
    val name = if (apple) session.adminText("settings.push.apple") else session.adminText("settings.push.google")
    NessieSection(title = name) {
        NessieListRow(
            if (apple) session.adminText("settings.push.signingKey")
            else session.adminText("settings.push.serviceAccount"),
            accessory = if (!configured) NessieRowAccessory.Chevron
                else NessieRowAccessory.Pill(session.adminText("settings.push.configured"), NessieTone.Success),
            onClick = {
                actions.notice = null
                editing = true
            },
        )
        if (configured) CredentialDetails(session, apple, credential)
    }
    AdvancedOutcome(actions)
    if (configured) {
        AdvancedButton(
            if (apple) session.adminText("settings.push.sendTest") else session.adminText("settings.push.validate"),
            loading = actions.busy == "test", enabled = actions.busy == null,
        ) {
            val body = JSONObject().put("provider", provider)
                .put("locale", session.page.copy.locale.toLanguageTag())
            actions.run("test", session.adminText("settings.push.feedback.testFailed"), exactly = true) {
                check(session.post(PUSH + "test", body).optBoolean("ok"))
                actions.notice = session.adminText("settings.push.feedback.tested")
            }
        }
        RemoveCredential(session, actions, provider, changed)
    }
    NessieSheet(name, editing, { editing = false }, size = NessieSheetSize.Large) {
        PushUpload(session, provider) {
            editing = false
            actions.error = null
            actions.notice = session.adminText("settings.push.feedback.saved")
            changed()
        }
    }
}

@Composable
private fun CredentialDetails(session: AdminSession, apple: Boolean, credential: JSONObject) {
    val copy = rememberAdvancedCopy(session)
    if (apple) {
        NessieValueRow(session.adminText("settings.push.keyId"), credential.text("keyId"), isMonospaced = true)
        NessieValueRow(session.adminText("settings.push.teamId"), credential.text("teamId"), isMonospaced = true)
        NessieValueRow(session.adminText("settings.push.topic"), credential.text("topic"), isMonospaced = true)
        NessieValueRow(
            session.adminText("settings.push.environment"),
            if (credential.text("environment") == "sandbox")
                session.adminText("settings.push.environments.sandbox")
            else session.adminText("settings.push.environments.production"),
        )
    } else {
        NessieValueRow(
            session.adminText("settings.push.projectId"), credential.text("projectId"), isMonospaced = true,
        )
        NessieValueRow(
            session.adminText("settings.push.clientEmail"), credential.text("clientEmail"), isMonospaced = true,
        )
    }
    NessieValueRow(session.adminText("settings.push.updated"), copy.dateTime(credential.text("updatedAt")))
}

@Composable
private fun RemoveCredential(
    session: AdminSession, actions: AdvancedActions, provider: String, changed: () -> Unit,
) {
    var removing by remember { mutableStateOf(false) }
    val apple = provider == "apns"
    AdvancedButton(
        session.adminText("settings.common.remove"), destructive = true, loading = actions.busy == "remove",
        enabled = actions.busy == null,
    ) { removing = true }
    NessieConfirm(
        isPresented = removing,
        title = if (apple) session.adminText("settings.push.removeApnsTitle")
            else session.adminText("settings.push.removeFcmTitle"),
        confirmTitle = session.adminText("settings.common.remove"),
        cancelTitle = session.adminText("settings.common.cancel"),
        onConfirm = {
            removing = false
            actions.run("remove", session.adminText("settings.push.feedback.removeFailed"), exactly = true) {
                check(session.delete(PUSH + provider).optBoolean("ok"))
                actions.notice = session.adminText("settings.push.feedback.removed")
                changed()
            }
        },
        onDismiss = { removing = false },
        message = if (apple) session.adminText("settings.push.removeApnsBody")
            else session.adminText("settings.push.removeFcmBody"),
        destructive = true,
    )
}

private val KEY_NAME = Regex("""AuthKey_([A-Za-z0-9]+)\.p8""")

/** Sends the chosen credential file to the provider's own settings route and keeps nothing of it. */
@Composable
private fun PushUpload(session: AdminSession, provider: String, saved: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    val apple = provider == "apns"
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var keyId by remember { mutableStateOf("") }
    var teamId by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var environment by remember { mutableStateOf("production") }
    var tried by remember { mutableStateOf(false) }
    val enabled = actions.busy == null
    AdvancedFilePick(
        session,
        if (apple) session.adminText("settings.push.signingKey")
        else session.adminText("settings.push.serviceAccount"),
        if (apple) arrayOf("*/*") else arrayOf("application/json", "text/plain"), file, required = true,
        error = if (tried && file == null) session.adminText("settings.push.fileRequired") else null,
        enabled = enabled,
    ) { chosen ->
        file = chosen
        // Apple names the file after the key it holds.
        if (apple) KEY_NAME.matchEntire(chosen?.name.orEmpty())?.let { keyId = it.groupValues[1] }
    }
    if (apple) {
        AdvancedInput(
            session.adminText("settings.push.keyId"), keyId, { keyId = it }, placeholder = "ABC123DEFG",
            code = true, enabled = enabled,
        )
        AdvancedInput(
            session.adminText("settings.push.teamId"), teamId, { teamId = it }, placeholder = "TEAM123456",
            required = true, code = true, enabled = enabled,
            error = if (tried && teamId.isBlank()) session.adminText("settings.push.teamIdRequired") else null,
        )
        AdvancedInput(
            session.adminText("settings.push.bundleId"), topic, { topic = it }, placeholder = "com.example.app",
            required = true, code = true, enabled = enabled,
            error = if (tried && topic.isBlank()) session.adminText("settings.push.bundleIdRequired") else null,
        )
        AdvancedChoice(
            session.adminText("settings.push.environment"), environment, { environment = it },
            listOf(
                NessieOption("production", session.adminText("settings.push.environments.production")),
                NessieOption("sandbox", session.adminText("settings.push.environments.sandbox")),
            ),
            enabled = enabled,
        )
    }
    AdvancedOutcome(actions)
    AdvancedButton(
        if (enabled) session.adminText("settings.push.save") else session.adminText("settings.common.saving"),
        variant = NessieButtonVariant.Primary, loading = !enabled,
    ) {
        tried = true
        val chosen = file
        if (chosen == null || apple && (teamId.isBlank() || topic.isBlank())) return@AdvancedButton
        val fields = if (!apple) emptyMap() else buildMap {
            put("teamId", teamId.trim())
            put("topic", topic.trim())
            put("environment", environment)
            if (keyId.isNotBlank()) put("keyId", keyId.trim())
        }
        actions.run("save", session.adminText("settings.push.feedback.saveFailed"), exactly = true) {
            check(chosen.name.endsWith(if (apple) ".p8" else ".json", ignoreCase = true))
            val answer = session.page.upload(
                chosen.uri.toString(), chosen.name, if (apple) "application/octet-stream" else "application/json",
                PUSH + provider, CREDENTIAL_BYTES, method = "PUT", fields = fields,
            )
            check(answer.optBoolean("ok"))
            saved()
        }
    }
}
