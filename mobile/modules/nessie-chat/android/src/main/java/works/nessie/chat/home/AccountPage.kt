package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.graphics.painter.BitmapPainter
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

/** Only the signed-in account directory may supply an external HTTPS photo.
 * Embedded shell and transcript pictures continue to be data only. */
@Composable
internal fun menuPicture(value: String, account: Boolean = false): BitmapPainter? {
    val public = account && value.startsWith("https://")
    if (!public && !value.startsWith("data:image/")) return null
    return key(value, public) {
        produceState<BitmapPainter?>(null) {
            this.value = readingImage(value, public, 160)?.let { BitmapPainter(it) }
        }.value
    }
}

@Composable
private fun accountPicture(cache: TranscriptPictures, user: JSONObject?, id: String): BitmapPainter? {
    if (user == null || user.id != id) return null
    val picture = rememberPersonPicture(cache, personPicturePaths(user, id))
    return menuPicture(picture.ifBlank { user.text("avatarUrl") }, account = true)
}

private data class AccountData(val user: JSONObject, val statuses: List<JSONObject>, val presence: JSONObject?)
private suspend fun PageSession.readAccount() = coroutineScope {
    val me = async { get("/api/auth/me").obj("user") }
    val presence = async { get("/api/v1/identity/presence").rows("users").find { it.text("userId") == route.user } }
    val statuses = async { page("/api/v1/identity/statuses").rows("data") }
    AccountData(me.await(), statuses.await(), presence.await())
}

@Composable
internal fun AccountPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    var logout by remember { mutableStateOf(false) }
    val state = readPage(session.route.owner, actions.version) { session.readAccount() }
    val failure = t("Could not complete this action. Try again.")
    val palette = LocalPagePalette.current
    if (palette["restoring"] != "true") LaunchedEffect(session.route.owner) { session.emit("accounts") }
    fun write(path: String, method: String, body: JSONObject? = null) = actions.submit(path, failure) {
        session.exchange("/api/v1/identity/$path", method, body)
        actions.refresh()
    }
    NessieSheet(t("Account"), true, { session.emit("close") }, size = NessieSheetSize.Large) {
        if (state.failed) NessieErrorState(failure, onRetry = actions::refresh)
        if (state.loading) NessieSpinner(label = t("Loading…"))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val pictures = remember(session, LocalGrantRevision.current) { TranscriptPictures(session) }
        val published = palette["userPhoto"].orEmpty().takeIf { palette["photoUserId"] == session.route.user }
        val account = state.value
        val name = account?.user?.text("displayName").orEmpty().ifEmpty { palette["userName"].orEmpty() }
        NessieSection {
            NessieListRow(name, subtitle = account?.user?.text("email"),
                leading = NessieRowLeading.Avatar(name, menuPicture(published.orEmpty())
                    ?: accountPicture(pictures, account?.user, session.route.user)))
            NessieListRow(t("Add account"), leading = NessieRowLeading.Icon(NessieIconName.PersonAdd),
                onClick = { session.open("/login?intent=add-account") })
            session.route.accounts.forEach { row ->
                val user = row.obj("user")
                val email = user.text("email")
                val label = user.text("displayName").ifBlank { email }
                NessieListRow(label, subtitle = email.takeIf { it.isNotBlank() && it != label },
                    leading = NessieRowLeading.Avatar(label, accountPicture(pictures, user, user.id)),
                    onClick = { session.emit("switch-account", user.id) })
            }
        }
        if (account != null) {
            val manual = account.presence?.text("manualState").orEmpty().ifEmpty { "auto" }
            val status = when (account.presence?.text("state")) {
                "online" -> t("Active")
                "away" -> t("Away")
                else -> t("Offline")
            }
            NessieSection(title = t("Availability") + " · " + status) {
                NessieSegmentedControl(t("Availability"), manual, { value ->
                    if (actions.busy == null) write("presence/me", "PUT",
                        JSONObject().put("state", if (value == "auto") JSONObject.NULL else value))
                }, listOf(NessieOption("auto", t("Auto")), NessieOption("active", t("Active")), NessieOption("away", t("Away"))))
                NessieListRow(t(if (account.statuses.isEmpty()) "Set up statuses" else "Edit statuses"),
                    accessory = NessieRowAccessory.Chevron, onClick = { session.open("/settings/status") })
                account.statuses.forEach { item ->
                    val selected = item.optBoolean("activeNow")
                    NessieListRow(item.text("emoji") + " " + item.text("label").ifEmpty { item.text("name") },
                        accessory = if (selected) NessieRowAccessory.Check else null,
                        onClick = if (actions.busy != null) null else ({
                            if (selected) write("statuses/active", "DELETE")
                            else write("statuses/" + segment(item.id) + "/activate", "POST", JSONObject())
                        }))
                }
            }
        }
        NessieSection {
            NessieListRow(t("Language"), accessory = NessieRowAccessory.Value(t.locale.getDisplayName(t.locale)))
            NessieSwitchRow(t("Focus mode"), palette["focus"] == "true", { session.emit("focus") })
            val links = listOf("Alerts" to "/alerts", "Clients" to "/comms", "News" to "/news",
                "Your settings" to "/settings", "Send feedback" to "/feedback")
            links.forEach { (label, path) ->
                NessieListRow(t(label), accessory = NessieRowAccessory.Chevron, onClick = { session.open(path) })
            }
            if (account?.user?.optBoolean("superAdmin") == true) NessieListRow(t("Debug"),
                onClick = { session.open("/admin/advanced/debug") })
            NessieListRow(t("Open in web"), onClick = { session.emit("present-account-web") })
            NessieListRow(t("Sign out"), destructive = true, onClick = { logout = true })
        }
    }
    NessieConfirm(logout, t("Sign out of this account?"), t("Sign out"), t("Cancel"),
        { logout = false; session.emit("logout") }, { logout = false })
}
