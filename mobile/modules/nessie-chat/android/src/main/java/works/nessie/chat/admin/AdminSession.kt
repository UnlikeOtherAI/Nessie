package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Looks up a localized string in `Admin.xcstrings` (`namespace.key`) with `{{var}}` interpolation. */
internal fun PageSession.adminText(key: String, vararg args: Pair<String, Any?>): String =
    copy.text("Admin", key, *args)

/** Viewer identity and permissions loaded from `/api/auth/me` for the active team grant. */
internal data class AdminViewer(val raw: JSONObject) {
    /** An answer that differs only in when the sign-in was renewed must not start the page again. */
    fun saysTheSame(other: AdminViewer): Boolean = raw.toString() == other.raw.toString()

    private val user get() = raw.obj("user")
    private val context get() = raw.obj("context")
    private val auth get() = raw.obj("auth")

    val userId: String get() = user.text("id")
    val displayName: String get() = user.text("displayName")
    val email: String get() = user.text("email")
    val superAdmin: Boolean get() = user.optBoolean("superAdmin")
    val safeguardingReviewer: Boolean get() = superAdmin && user.optBoolean("safeguardingReviewer")
    val roleIds: List<String> get() {
        val arr = user.optJSONArray("roleIds") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optString(it).takeIf(String::isNotEmpty) }
    }
    val isOwner: Boolean get() = "owner" in roleIds
    val isAdmin: Boolean get() = "admin" in roleIds
    val isOwnerOrAdmin: Boolean get() = isOwner || isAdmin
    val standing: String get() = context.text("standing")
    val isGuest: Boolean get() = standing == "guest"
    val teamId: String get() = context.text("teamId")

    /** UOA's directory entry of the team this session is on; without one, the memberships name it. */
    private val listed: JSONObject? get() = raw.rows("uoaTeams").let { rows ->
        rows.firstOrNull { it.optBoolean("active") }
            ?: rows.firstOrNull { it.text("teamId") == teamId || it.text("avatarTeamId") == teamId }
    }

    /** `activeTeam` in `admin/src/lib/teams.ts`: the session's own `context` carries ids only. */
    val teamName: String get() = listed?.text("label").orEmpty().ifEmpty {
        raw.rows("memberships").flatMap { it.rows("projects") }.flatMap { it.rows("teams") }
            .firstOrNull { it.text("teamId") == teamId }?.text("teamName").orEmpty()
    }
    val organizationId: String get() = context.text("organizationId")
    val organizationName: String get() = listed?.text("orgName").orEmpty().ifEmpty {
        raw.rows("memberships").firstOrNull { it.text("organizationId") == organizationId }
            ?.text("organizationName").orEmpty()
    }
    val teamInterface: String get() = context.text("teamInterface")
    val providerType: String get() = auth.text("providerType")
    val isUoa: Boolean get() = providerType == "uoa"
    val authProviderId: String get() = auth.text("providerId")
    val allowedSections: List<String> get() {
        val arr = context.optJSONArray("allowedSections") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optString(it).takeIf(String::isNotEmpty) }
    }
    val writesToClients: Boolean get() = allowedSections.isEmpty() || "comms" in allowedSections

    companion object {
        fun of(me: JSONObject): AdminViewer {
            me.optJSONObject("auth")?.run { listOf("issuedAt", "expiresAt").forEach(::remove) }
            return AdminViewer(me)
        }
    }
}

/** Shared session & action helper passed into every native Admin screen on Android. */
internal class AdminSession(
    val page: PageSession,
    val route: AdminRoute,
    val viewer: AdminViewer,
) {
    val query: Map<String, String> get() = route.query

    fun adminText(key: String, vararg args: Pair<String, Any?>): String = page.adminText(key, *args)

    fun open(address: String) = page.open(address)
    fun back() = page.emit("back")
    fun follow(url: String) = page.follow(url)
    fun openExternal(url: String) = page.emit("open-external", url)
    fun openBrowser() = page.emit("open-browser")
    fun signOut() = page.emit("logout")
    fun switchTeam(teamId: String) = page.emit("switch-team", teamId)
    fun pictureReplaced() = page.emit("picture-replaced")
    fun teamPictureReplaced() = page.emit("team-picture-replaced")
    fun refreshSession() = page.emit("renew", page.route.revision.toString())
    fun openDictation() = page.emit("open-dictation")

    suspend fun get(path: String): JSONObject = page.get(path)
    suspend fun envelope(path: String): JSONObject = page.exchange(path, "GET")
    suspend fun post(path: String, body: JSONObject = JSONObject()): JSONObject =
        page.exchange(path, "POST", body).obj("data")
    suspend fun patch(path: String, body: JSONObject = JSONObject()): JSONObject =
        page.exchange(path, "PATCH", body).obj("data")
    suspend fun put(path: String, body: JSONObject = JSONObject()): JSONObject =
        page.exchange(path, "PUT", body).obj("data")
    suspend fun delete(path: String, body: JSONObject? = null): JSONObject =
        page.exchange(path, "DELETE", body).obj("data")

    fun errorMessage(error: Throwable, fallback: String? = null): String {
        if (error is CancellationException) throw error
        if (error is PageFailure) {
            val detail = error.detail?.text("message").orEmpty()
                .ifEmpty { error.detail?.obj("error")?.text("message").orEmpty() }
            if (detail.isNotEmpty()) return detail
        }
        return fallback ?: adminText("common.forms.actionFailed")
    }
}

/** Standard native Admin screen wrapper with pull-to-refresh, billing-hold banner and `works.nessie.ui` chrome. */
@Composable
internal fun AdminScreen(
    session: PageSession,
    title: String,
    onRefresh: (suspend () -> Unit)? = null,
    onBack: () -> Unit = { session.emit("back") },
    content: @Composable ColumnScope.() -> Unit,
) {
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { PageTopBar(title, leading = NessieBarLeading.Back(onBack)) },
        onRefresh = onRefresh,
    ) {
        if (session.uri.path?.startsWith("/admin/billing") == true) {
            val sent = LocalPagePalette.current["billingHold"]
            val held = remember(session.copy, sent) { BillingNotice.read(session, sent) }
            if (held != null) NessieNotice(held.body, title = held.title, tone = NessieTone.Warning)
        }
        content()
    }
}

/** Reusable pagination footer matching the web Admin pagination contract. */
@Composable
internal fun AdminPager(
    session: AdminSession,
    page: Int,
    pageCount: Int,
    total: Int? = null,
    pageSize: Int = 25,
    onPage: (Int) -> Unit,
    onPageSize: ((Int) -> Unit)? = null,
) {
    val safeCount = maxOf(1, pageCount)
    if (safeCount <= 1 && page <= 1 && (onPageSize == null || (total ?: 0) <= 25)) return
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessiePager(
            page = page,
            hasNext = page < safeCount,
            onPrevious = { if (page > 1) onPage(page - 1) },
            onNext = { if (page < safeCount) onPage(page + 1) },
            pageCount = safeCount,
        )
        if (onPageSize != null) {
            val sizes = setOf(pageSize, 10, 25, 50, 100).sorted()
            NessieFormField(
                session.adminText("common.pagination.itemsPerPage"),
                modifier = Modifier.padding(horizontal = NessieSpace.s16),
            ) {
                NessieSelect(
                    placeholder = session.adminText("common.pagination.itemsPerPage"),
                    value = pageSize,
                    onChange = onPageSize,
                    options = sizes.map { NessieOption(it, it.toString()) },
                )
            }
        }
    }
}

internal fun adminQuery(value: String): String = Uri.encode(value)
