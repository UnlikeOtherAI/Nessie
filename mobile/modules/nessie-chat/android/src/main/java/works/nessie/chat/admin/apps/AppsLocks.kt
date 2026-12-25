package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** An app's locks in words, shared by the app's Manage tab and the company's Locked apps. */
internal object AppLockCopy {
    fun scopes(app: JSONObject): List<String> = app.appsStrings("lockScopes")

    fun locked(app: JSONObject, scope: String): Boolean = app.rows("locks").any { it.text("scope") == scope }

    fun sentence(session: AdminSession, lock: JSONObject, names: Map<String, String>): String {
        val date = session.appsDate(lock.text("lockedAt"))
        val name = names[lock.text("lockedBy")]
        val datePart =
            "datePart" to if (date.isEmpty()) "" else " " + session.adminText("apps.locks.since", "date" to date)
        val byPart =
            "byPart" to (name?.let { " " + session.adminText("apps.locks.by", "name" to it) } ?: "")
        return if (lock.text("scope") == "instance") {
            session.adminText("apps.locks.sentence.instance", datePart, byPart)
        } else {
            session.adminText("apps.locks.sentence.organization", datePart, byPart)
        }
    }

    fun action(session: AdminSession, scope: String, locked: Boolean): String {
        val instance = scope == "instance"
        val audience = "audience" to
            if (instance) session.adminText("apps.locks.audience.instance")
            else session.adminText("apps.locks.audience.organization")
        if (locked) {
            return if (instance) session.adminText("apps.locks.action.unlock.instance", audience)
            else session.adminText("apps.locks.action.unlock.organization", audience)
        }
        return if (instance) session.adminText("apps.locks.action.lock.instance", audience)
        else session.adminText("apps.locks.action.lock.organization", audience)
    }

    fun held(session: AdminSession, app: JSONObject, scope: String): String {
        if (app.optBoolean("managedByIntegration")) return session.adminText("apps.locks.held.integration")
        return if (scope == "instance") session.adminText("apps.locks.held.instance")
        else session.adminText("apps.locks.held.organization")
    }

    /** The locks in force that are somebody else's to lift. */
    fun heldScopes(app: JSONObject): List<String> {
        val mine = scopes(app)
        return app.rows("locks").map { it.text("scope") }.filter { it !in mine }
    }

    /** People by id, "you" for the viewer, so a lock can say who set it. */
    suspend fun names(session: AdminSession): Map<String, String> {
        val users = try {
            session.envelope("/api/v1/identity/users").rows("data")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            emptyList()
        }
        val names = users.associate { it.id to appsLabel(it) }.toMutableMap()
        names[session.viewer.userId] = session.adminText("apps.locks.you")
        return names
    }
}

/** The words a record is shown under: its name, or the next best thing it says about itself. */
internal fun appsLabel(record: JSONObject): String =
    record.appsText("displayName") ?: record.appsText("name") ?: record.appsText("label")
        ?: record.appsText("title") ?: ""

/** Manage, Lock: what holds the app, what the viewer can change, and who can change the rest. */
@Composable
internal fun AppLockSection(session: AdminSession, app: JSONObject, onChanged: () -> Unit) {
    var names by remember { mutableStateOf(emptyMap<String, String>()) }
    var pending by remember { mutableStateOf("") }
    var confirming by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    LaunchedEffect(Unit) { names = AppLockCopy.names(session) }
    fun apply(scope: String, locked: Boolean) {
        write.run(session.adminText("apps.locks.changeError")) {
            val action = if (locked) "lock" else "unlock"
            session.post("/api/v1/integrations/mcp/catalog/${segment(app.id)}/$action", appsBody("scope" to scope))
            onChanged()
        }
    }
    val locks = app.rows("locks")
    val scopes = AppLockCopy.scopes(app)
    val instance = pending == "instance"
    AppsStack {
        NessieSectionHeader(session.adminText("apps.manage.lock"))
        if (locks.isEmpty()) {
            AppsProse(session.adminText("apps.locks.openSentence"))
        } else {
            locks.forEach { lock -> AppsProse(AppLockCopy.sentence(session, lock, names)) }
            AppsProse(session.adminText("apps.locks.consequence"))
        }
        AppLockCopy.heldScopes(app).forEach { scope ->
            NessiePageMargin {
                NessieNotice(
                    AppLockCopy.held(session, app, scope), title = AppLockCopy.action(session, scope, true),
                )
            }
        }
        scopes.forEach { scope ->
            key(scope) {
                val isLocked = AppLockCopy.locked(app, scope)
                AppsAction(AppLockCopy.action(session, scope, isLocked), disabled = write.busy) {
                    if (isLocked) {
                        apply(scope, false)
                    } else {
                        pending = scope
                        confirming = true
                    }
                }
            }
        }
        if (scopes.isEmpty() && locks.isEmpty()) {
            AppsProse(
                if (app.optBoolean("managedByIntegration")) {
                    session.adminText("apps.locks.unavailable.integration")
                } else {
                    session.adminText("apps.locks.unavailable.organization")
                },
            )
        }
        AppsFailure(write.failure)
    }
    val title = arrayOf(
        "name" to app.text("displayName"),
        "audience" to if (instance) session.adminText("apps.locks.confirm.audience.instance")
        else session.adminText("apps.locks.confirm.audience.organization"),
    )
    NessieConfirm(
        confirming,
        if (instance) session.adminText("apps.locks.confirm.title.instance", *title)
        else session.adminText("apps.locks.confirm.title.organization", *title),
        confirmTitle = AppLockCopy.action(session, pending, false),
        cancelTitle = session.adminText("apps.connect.cancel"),
        onConfirm = { apply(pending, true) },
        onDismiss = { confirming = false },
        message = if (instance) session.adminText("apps.locks.confirm.body.instance")
        else session.adminText("apps.locks.confirm.body.organization"),
        destructive = false,
    )
}
