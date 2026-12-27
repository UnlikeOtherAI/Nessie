package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.graphics.painter.BitmapPainter
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.util.Locale
import works.nessie.ui.*

/** Only the signed-in account directory may supply an external HTTPS photo.
 * Embedded shell and transcript pictures continue to be data only. */
internal object AvatarBitmapCache {
    private const val MAX_BYTES = 2 * 1024 * 1024
    private val cache = object : android.util.LruCache<String, androidx.compose.ui.graphics.ImageBitmap>(MAX_BYTES) {
        override fun sizeOf(key: String, value: androidx.compose.ui.graphics.ImageBitmap) =
            (value.width * value.height * 4).coerceAtLeast(1)
    }

    fun get(key: String): androidx.compose.ui.graphics.ImageBitmap? = cache.get(key)
    fun put(key: String, bitmap: androidx.compose.ui.graphics.ImageBitmap) { cache.put(key, bitmap) }
    fun clear() { cache.evictAll() }
}

@Composable
internal fun menuPicture(value: String, account: Boolean = false): BitmapPainter? {
    val public = account && value.startsWith("https://")
    if (!public && !value.startsWith("data:image/")) return null
    val cacheKey = if (public) value else value.hashCode().toString() + ":" + value.length
    val cached = AvatarBitmapCache.get(cacheKey)
    if (cached != null) return remember(cached) { BitmapPainter(cached) }
    return key(cacheKey, public) {
        produceState<BitmapPainter?>(null) {
            val decoded = readingImage(value, public, 128)
            if (decoded != null) {
                AvatarBitmapCache.put(cacheKey, decoded)
                this.value = BitmapPainter(decoded)
            }
        }.value
    }
}

@Composable
private fun accountPicture(cache: TranscriptPictures, user: JSONObject?, id: String): BitmapPainter? {
    if (user == null || user.id != id) return null
    val picture = rememberPersonPicture(cache, personPicturePaths(user, id))
    return menuPicture(picture.ifBlank { user.text("avatarUrl") }, account = true)
}

/** A language in its own words: somebody who reads only that one has to find it. */
private fun languageName(locale: Locale): String =
    locale.getDisplayName(locale).replaceFirstChar { it.titlecase(locale) }

/** As many accounts as one device keeps signed in (`MAX_SIGNED_IN_ACCOUNTS`). */
private const val SIGNED_IN_LIMIT = 6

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
    var languages by remember { mutableStateOf(false) }
    val state = readPage(session.route.owner, actions.version) { session.readAccount() }
    val failure = t("Could not complete this action. Try again.")
    val palette = LocalPagePalette.current
    LaunchedEffect(session.route.owner) { session.emit("accounts") }
    fun write(path: String, method: String, body: JSONObject? = null) = actions.submit(path, failure) {
        session.exchange("/api/v1/identity/$path", method, body)
        actions.refresh()
    }
    NessieSheet(t("Account"), true, { session.emit("close") }, size = NessieSheetSize.Large) {
        if (state.failed) NessieErrorState(failure, onRetry = actions::refresh)
        if (state.initialLoading) NessieSpinner(label = t("Loading…"))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val pictures = rememberPictures(session, LocalGrantRevision.current)
        val published = palette["userPhoto"].orEmpty().takeIf { palette["photoUserId"] == session.route.user }
        val account = state.value
        val name = account?.user?.text("displayName").orEmpty().ifEmpty { palette["userName"].orEmpty() }
        NessieSection {
            NessieListRow(name, subtitle = account?.user?.text("email"),
                leading = NessieRowLeading.Avatar(name, menuPicture(published.orEmpty())
                    ?: accountPicture(pictures, account?.user, session.route.user)))
            val mayAdd = session.route.accounts.size + 1 < SIGNED_IN_LIMIT
            NessieListRow(t("Add account"), leading = NessieRowLeading.Icon(NessieIconName.PersonAdd),
                subtitle = if (mayAdd) null else t("Sign out of an account on this device to add another."),
                onClick = if (mayAdd) ({ session.open("/login?intent=add-account") }) else null)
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
                    val manualStatus = item.optBoolean("isActive")
                    val emoji = item.text("emoji").ifEmpty { "💬" }
                    NessieListRow(emoji + " " + item.text("label").ifEmpty { item.text("name") },
                        accessory = if (selected) NessieRowAccessory.Check else null,
                        onClick = if (actions.busy != null || (selected && !manualStatus)) null else ({
                            if (manualStatus) write("statuses/active", "DELETE")
                            else write("statuses/" + segment(item.id) + "/activate", "POST", JSONObject())
                        }))
                }
            }
        }
        NessieSection(title = t("Text size")) {
            NessieSegmentedControl(t("Text size"), palette["textSize"] ?: "medium",
                { session.emit("text-size", it) }, listOf("small", "medium", "large").map { size ->
                    NessieOption(size, t("textSize.$size"))
                })
        }
        NessieSection {
            NessieListRow(t("Language"), accessory = NessieRowAccessory.Value(languageName(t.locale)),
                onClick = { languages = true })
            NessieSwitchRow(t("Focus mode"), palette["focus"] == "true", { session.emit("focus") })
            val links = listOf("Alerts" to "/alerts", "Clients" to "/comms", "News" to "/news",
                "Your settings" to "/settings", "Send feedback" to "/feedback")
            val unread = mapOf("/news" to (palette["unreadNews"]?.toIntOrNull() ?: 0),
                "/alerts" to maxOf(palette["unreadAlerts"]?.toIntOrNull() ?: 0, remindersIn(palette)))
            links.forEach { (label, path) ->
                val count = unread[path] ?: 0
                val accessory = if (count > 0) NessieRowAccessory.Badge(count) else NessieRowAccessory.Chevron
                NessieListRow(t(label), accessory = accessory, onClick = { session.open(path) })
            }
            if (account?.user?.optBoolean("superAdmin") == true) NessieListRow(t("Debug"),
                onClick = { session.open("/admin/advanced/debug") })
            // Signing out of one of several goes on as the next one, so the row says which account it ends.
            val email = account?.user?.text("email").orEmpty().takeIf { session.route.accounts.isNotEmpty() }
            NessieListRow(if (email.isNullOrEmpty()) t("Sign out") else t("Sign out of %@", email),
                destructive = true, onClick = { logout = true })
        }
    }
    NessieSelectSheet(t("Language"), languages, { languages = false }, PageCopy.languages.map { tag ->
        NessieOption(tag, languageName(Locale.forLanguageTag(tag)))
    }, emptyTitle = t("Language"), value = t.locale.toLanguageTag(), onChange = { session.emit("language", it) })
    NessieConfirm(logout, t("Sign out of this account?"), t("Sign out"), t("Cancel"),
        { logout = false; session.emit("logout") }, { logout = false })
}
