package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private val keyScopes = listOf("organization", "team", "project", "personal")

/** An access key with the level that decides over it: which one applies, and which is locked or overridden. */
internal class AdvancedKey(
    private val session: AdminSession, val raw: JSONObject, val projectName: String, chain: List<JSONObject>,
) {
    val reference = raw.text("reference")
    val name = raw.text("name")
    val scope = raw.text("scopeType")
    val active = raw.text("status") == "active"
    val manageable = raw.optBoolean("viewerMayManage") && active
    private val ordered = keyScopes.mapNotNull { scope -> chain.firstOrNull { it.text("scopeType") == scope } }
    private val lock = ordered.firstOrNull { it.optBoolean("locked") }
    private val winner = lock ?: ordered.lastOrNull()

    /** Which one applies, or what stands in its way. */
    val standing: String get() {
        if (!active) return session.adminText("settings.secrets.statuses." + raw.text("status"))
        val decides = winner ?: return ""
        if (decides.text("reference") == reference) return listOfNotNull(
            session.adminText("settings.secrets.effective"),
            if (raw.optBoolean("locked")) session.adminText("settings.secrets.locked") else null,
        ).joinToString(" · ")
        val deciding = decides.text("scopeType")
        val words = "scope" to scopeName(session, deciding).lowercase(session.page.copy.locale)
        return if (lock != null && keyScopes.indexOf(deciding) < keyScopes.indexOf(scope)) {
            session.adminText("settings.secrets.lockedBy", words)
        } else session.adminText("settings.secrets.overriddenBy", words)
    }

    companion object {
        fun scopeName(session: AdminSession, scope: String) = session.adminText("settings.secrets.scopes." + scope)

        /** Every key of this team, each resolved along its own chain of organisation, team, project and person. */
        fun resolve(session: AdminSession, secrets: List<JSONObject>, projects: List<JSONObject>): List<AdvancedKey> {
            val viewer = session.viewer
            return secrets.mapNotNull { secret ->
                val scope = secret.text("scopeType")
                val place = secret.text("scopeId")
                if (scope == "team" && place != viewer.teamId) return@mapNotNull null
                val project = if (scope == "project") place else viewer.raw.obj("context").text("projectId")
                val chain = secrets.filter {
                    it.text("name") == secret.text("name") && it.text("status") == "active" &&
                        when (it.text("scopeType")) {
                            "personal" -> it.text("scopeId") == viewer.userId
                            "team" -> it.text("scopeId") == viewer.teamId
                            "project" -> it.text("scopeId") == project
                            else -> true
                        }
                }
                val inChain = chain.any { it.text("reference") == secret.text("reference") }
                val named = if (scope != "project") "" else
                    projects.firstOrNull { it.id == place }?.text("name") ?: place
                AdvancedKey(session, secret, named, if (inChain) chain else emptyList())
            }
        }
    }
}

private class AdvancedKeysRead(val secrets: List<JSONObject>, val projects: List<JSONObject>)

@Composable
internal fun AdvancedKeys(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    var revoked by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    AdvancedText(session.adminText("settings.secrets.intro"), color = NessieColorRole.Ink)
    AdvancedText(
        session.adminText("settings.secrets.metadataNotice") + " " + session.adminText("settings.secrets.cascade"),
    )
    AdvancedButton(session.adminText("settings.secrets.addKey"), variant = NessieButtonVariant.Primary) {
        actions.notice = null
        creating = true
    }
    NessieSection {
        NessieSwitchRow(session.adminText("settings.secrets.showRevoked"), revoked, { revoked = it })
    }
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "keys", session.adminText("common.forms.actionFailed"), version = refresh to actions.version,
        load = { readKeys(session) },
    ) { read ->
        KeyList(session, actions, read, revoked)
        NessieSheet(
            session.adminText("settings.secrets.addKey"), creating, { creating = false }, size = NessieSheetSize.Large,
        ) {
            AdvancedKeyForm(session, read.projects) {
                creating = false
                actions.notice = session.adminText("settings.secrets.saved")
                actions.refresh()
            }
        }
    }
}

private suspend fun readKeys(session: AdminSession): AdvancedKeysRead {
    val secrets = session.envelope("/api/v1/workflows/secrets").rows("data")
    val projects = try {
        session.envelope("/api/v1/tasks/projects").rows("data")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        emptyList()
    }
    return AdvancedKeysRead(secrets, projects)
}

@Composable
private fun KeyList(session: AdminSession, actions: AdvancedActions, read: AdvancedKeysRead, revoked: Boolean) {
    var selected by remember { mutableStateOf<AdvancedKey?>(null) }
    val keys = AdvancedKey.resolve(session, read.secrets, read.projects).filter { it.active != revoked }
    if (keys.isEmpty()) NessieEmptyState(
        if (revoked) session.adminText("settings.secrets.empty.revoked")
        else session.adminText("settings.secrets.empty.active"),
    ) else key(revoked) {
        AdvancedPages(session, keys, { it.reference }) { item ->
            val login = listOf(item.raw.text("userName"), item.raw.text("webAddress"))
            val place = listOf(AdvancedKey.scopeName(session, item.scope), item.projectName, item.standing)
            NessieListRow(
                item.name, subtitleLines = 4, accessory = NessieRowAccessory.Chevron, onClick = { selected = item },
                subtitle = listOf(login, place).map { line -> line.filter { it.isNotEmpty() }.joinToString(" · ") }
                    .filter { it.isNotEmpty() }.joinToString("\n"),
            )
        }
    }
    val open = selected
    NessieSheet(open?.name.orEmpty(), open != null, { selected = null }, size = NessieSheetSize.Large) {
        if (open != null) key(open.reference) {
            KeyDetails(session, open) { said ->
                selected = null
                actions.notice = said
                actions.refresh()
            }
        }
    }
}

/** One key: its name to use elsewhere, its value after signing in again, its details and its end. */
@Composable
private fun KeyDetails(session: AdminSession, item: AdvancedKey, done: (String) -> Unit) {
    val actions = rememberAdvancedActions(session)
    var editing by remember { mutableStateOf(false) }
    var revoking by remember { mutableStateOf(false) }
    if (editing) {
        AdvancedKeyForm(session, emptyList(), item) { done(session.adminText("settings.secrets.updated")) }
        AdvancedButton(session.adminText("settings.common.cancel")) { editing = false }
        return
    }
    AdvancedCopyField(session, session.adminText("settings.secrets.secretKey"), item.name)
    AdvancedCopyField(session, session.adminText("settings.secrets.reference"), item.reference)
    val note = item.raw.text("note")
    if (note.isNotEmpty()) AdvancedField(session.adminText("settings.secrets.note")) { NessieText(note) }
    if (!item.manageable) return
    AdminKeyReveal(session.page, remember(item.reference) { revealItem(session, item) })
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("settings.secrets.edit"), icon = NessieIconName.Pencil, enabled = actions.busy == null,
    ) { editing = true }
    AdvancedButton(
        if (actions.busy == null) session.adminText("settings.secrets.revoke")
        else session.adminText("settings.secrets.revoking"),
        destructive = true, loading = actions.busy != null,
    ) { revoking = true }
    NessieConfirm(
        isPresented = revoking, title = session.adminText("settings.secrets.revokeKeyTitle"),
        confirmTitle = session.adminText("settings.secrets.revokeSecret"),
        cancelTitle = session.adminText("settings.common.cancel"),
        onConfirm = {
            revoking = false
            actions.run("revoke", session.adminText("settings.secrets.revokeFailed")) {
                session.post("/api/v1/workflows/secrets/" + segment(item.reference) + "/revoke")
                done(session.adminText("settings.secrets.revoked"))
            }
        },
        onDismiss = { revoking = false },
        message = session.adminText("settings.secrets.revokeConfirmation", "name" to item.name), destructive = true,
    )
}

/** The words the native key control says. It reads the value itself, once the person has proved it is them. */
private fun revealItem(session: AdminSession, item: AdvancedKey): JSONObject {
    val words = JSONObject()
        .put("show", session.adminText("settings.secrets.reveal.show"))
        .put("hide", session.adminText("settings.secrets.reveal.hide"))
        .put("copy", session.adminText("settings.secrets.reveal.copy"))
        .put("copied", session.adminText("settings.secrets.reveal.copied"))
        .put("hidesItself", session.adminText("settings.secrets.reveal.hidesItself", "seconds" to "30"))
        .put("failed", session.adminText("settings.secrets.reveal.failed"))
        .put("copyFailed", session.adminText("settings.secrets.reveal.copyFailed"))
        .put("denied", session.adminText("settings.secrets.reveal.denied"))
        .put("rateLimited", session.adminText("settings.secrets.reveal.rateLimited"))
        .put("intro", session.adminText("settings.secrets.reveal.verify.intro"))
        .put("unavailable", session.adminText("settings.secrets.reveal.verify.unavailable"))
        .put("password", session.adminText("settings.secrets.reveal.verify.password"))
        .put("code", session.adminText("settings.secrets.reveal.verify.code"))
        .put("authenticator", session.adminText("settings.secrets.reveal.verify.authenticator"))
        .put("resend", session.adminText("settings.secrets.reveal.verify.resend"))
        .put("confirm", session.adminText("settings.secrets.reveal.verify.confirm"))
        .put("cancel", session.adminText("settings.common.cancel"))
        .put("wrongPassword", session.adminText("settings.secrets.reveal.verify.wrongPassword"))
        .put("wrongCode", session.adminText("settings.secrets.reveal.verify.wrongCode"))
        .put("verificationFailed", session.adminText("settings.secrets.reveal.verify.failed"))
    return JSONObject().put("id", item.reference).put("label", session.adminText("settings.secrets.value"))
        .put("words", words)
}
