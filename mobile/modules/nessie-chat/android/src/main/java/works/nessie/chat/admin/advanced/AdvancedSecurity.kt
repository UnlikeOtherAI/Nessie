package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Settings › Security for a person, and Admin › Security with what the organisation decides beside it. */
@Composable
internal fun AdvancedSecurityScreen(session: AdminSession) {
    val arriving = "code" in session.query || "authorize" in session.query
    var tab by remember { mutableStateOf(if (arriving) "programs" else session.query["tab"] ?: "keys") }
    var version by remember { mutableIntStateOf(0) }
    var administration by remember { mutableStateOf<String?>(null) }
    val organisation = session.page.uri.path?.startsWith("/settings/") != true
    LaunchedEffect(version, organisation) {
        if (organisation) administration = try {
            session.advancedAdministration()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            administration ?: "unavailable"
        }
    }
    val administers = administration == "allowed"
    val tabs = securityTabs(session, organisation, administers)
    val shown = if (tabs.any { it.value == tab }) tab else "keys"
    AdminScreen(session.page, session.adminText("settings.security.title"), onRefresh = { version++ }) {
        NessieTabStrip(shown, { tab = it }, tabs)
        when (shown) {
            "devices" -> Devices(session, version)
            "programs" -> AdvancedPrograms(session, version, organisation, administers)
            "sso" -> SingleSignOn(session, version)
            "audit" -> AdvancedAudit(session, version)
            "document-sharing" -> AdvancedSharing(session, version)
            else -> AdvancedKeys(session, version)
        }
    }
}

private fun securityTabs(session: AdminSession, organisation: Boolean, administers: Boolean): List<NessieTab<String>> {
    val manages = session.viewer.isOwnerOrAdmin
    return listOfNotNull(
        NessieTab("keys", session.adminText("settings.secrets.title")),
        NessieTab("programs", session.adminText("settings.security.nessieMcp")),
        NessieTab("devices", session.adminText("settings.security.activeSessions")),
        if (organisation && manages) NessieTab("sso", session.adminText("settings.sso.title")) else null,
        if (organisation && (manages || administers)) {
            NessieTab("audit", session.adminText("shell.adminNav.items.auditLog"))
        } else null,
        if (organisation && administers) {
            NessieTab("document-sharing", session.adminText("knowledgeContent.publicLinks.documentSharing"))
        } else null,
    )
}

/** What a signed-in session calls the device it runs on: its name, then what kind of session it is. */
internal fun advancedDevice(session: JSONObject): Pair<String, String> {
    val agent = session.text("userAgent")
    fun has(vararg marks: String) = marks.any { it in agent }
    when (session.text("clientType")) {
        "native-desktop" -> return "Nessie desktop app" to "Native app on a computer"
        "native-ios" -> return "Nessie iOS app" to "Native app on iPhone or iPad"
        "native-android" -> return "Nessie Android app" to "Native app on Android"
        "native-mobile" -> return "Nessie mobile app" to "Native app"
    }
    if (agent.isEmpty()) return "Unknown device" to "Browser session"
    val browser = when {
        has("Edg/", "EdgA/", "EdgiOS/") -> "Microsoft Edge"
        has("SamsungBrowser/") -> "Samsung Internet"
        has("OPR/", "Opera/") -> "Opera"
        has("FxiOS/", "Firefox/") -> "Firefox"
        has("CriOS/", "Chrome/") -> "Chrome"
        has("Version/") && has("Safari/") -> "Safari"
        else -> "Web browser"
    }
    val device = when {
        has("iPad") -> "iPad"
        has("iPhone") -> "iPhone"
        has("Android") -> if (has("Mobile")) "Android phone" else "Android tablet"
        has("Macintosh", "Mac OS X") -> "Mac"
        has("Windows") -> "Windows PC"
        has("Linux") -> "Linux computer"
        else -> "Unknown device"
    }
    val mobile = has("iPad", "iPhone", "Android")
    return "$browser on $device" to if (mobile) "Mobile browser session" else "Browser session"
}

@Composable
private fun Devices(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    val copy = rememberAdvancedCopy(session)
    var leaving by remember { mutableStateOf<JSONObject?>(null) }
    var changingPassword by remember { mutableStateOf(false) }
    if (session.viewer.providerType == "local-bootstrap") NessieSection {
        NessieListRow(
            session.adminText("settings.security.changePassword"),
            subtitle = session.adminText("settingsConnections.profileProvider.localAccount"),
            accessory = NessieRowAccessory.Chevron, onClick = { changingPassword = true },
        )
    } else AdvancedNotice(session.adminText("settings.security.identityProviderPassword"))
    AdvancedText(session.adminText("settings.security.sessionsDescription"))
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "sessions", session.adminText("common.forms.actionFailed"), version = refresh to actions.version,
        load = { session.envelope("/api/auth/sessions").rows("data") },
    ) { sessions ->
        if (sessions.isEmpty()) NessieEmptyState(session.adminText("settings.security.noSessions"))
        else AdvancedPages(
            session, sessions, { it.text("sessionId") }, title = session.adminText("settings.security.activeSessions"),
        ) { item ->
            val (name, detail) = advancedDevice(item)
            val current = item.optBoolean("current")
            NessieListRow(
                name, subtitleLines = 3,
                subtitle = detail + "\n" + session.adminText("settings.security.lastActive") + " " +
                    copy.dateTime(item.text("lastUsedAt")),
                accessory = if (current) {
                    NessieRowAccessory.Pill(session.adminText("settings.security.thisDevice"), NessieTone.Success)
                } else NessieRowAccessory.Chevron,
                onClick = if (current) null else ({ leaving = item }),
            )
        }
    }
    NessieSheet(
        session.adminText("settings.security.changePassword"), changingPassword, { changingPassword = false },
        size = NessieSheetSize.Large,
    ) { PasswordForm(session) { changingPassword = false } }
    val chosen = leaving
    NessieConfirm(
        isPresented = chosen != null, title = session.adminText("settings.security.signOutDeviceTitle"),
        confirmTitle = session.adminText("settings.profile.signOut"),
        cancelTitle = session.adminText("settings.common.cancel"),
        onConfirm = {
            leaving = null
            if (chosen != null) actions.run("sign-out", session.adminText("settings.security.revokeFailed")) {
                session.delete("/api/auth/sessions/" + segment(chosen.text("sessionId")))
                actions.refresh()
            }
        },
        onDismiss = { leaving = null },
        message = chosen?.let {
            session.adminText("settings.security.revokeSessionBody", "name" to advancedDevice(it).first)
        },
        destructive = true,
    )
}

/** Typed passwords live in this form only. */
@Composable
private fun PasswordForm(session: AdminSession, close: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var tried by remember { mutableStateOf(false) }
    val currentError = if (tried && current.isEmpty()) {
        session.adminText("settings.security.passwordRequired")
    } else null
    val nextError = if (tried && next.length < 8) session.adminText("settings.security.passwordMinimum") else null
    val againError = when {
        !tried -> null
        again.isEmpty() -> session.adminText("common.required")
        again != next -> session.adminText("settings.security.passwordMismatch")
        else -> null
    }
    AdvancedInput(
        session.adminText("settings.security.currentPassword"), current, { current = it }, required = true,
        error = currentError, secure = true,
    )
    AdvancedInput(
        session.adminText("settings.security.newPassword"), next, { next = it }, required = true,
        help = session.adminText("settings.security.passwordMinimum"), error = nextError, secure = true,
    )
    AdvancedInput(
        session.adminText("settings.security.confirmNewPassword"), again, { again = it }, required = true,
        error = againError, secure = true,
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        if (actions.busy == null) session.adminText("settings.security.changePassword")
        else session.adminText("settings.common.saving"),
        variant = NessieButtonVariant.Primary, loading = actions.busy != null,
    ) {
        tried = true
        if (current.isEmpty() || next.length < 8 || again != next) return@AdvancedButton
        val body = JSONObject().put("currentPassword", current).put("newPassword", next)
        actions.run("password", session.adminText("settings.security.passwordChangeFailed")) {
            session.post("/api/auth/password", body)
            close()
        }
    }
}

private const val SSO = "/api/v1/identity/organizations/current/sso"

/** How the organisation signs in. UnlikeOtherAI owns the settings; Nessie shows them and opens the way there. */
@Composable
private fun SingleSignOn(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    if (session.viewer.organizationName.isNotEmpty()) {
        AdvancedText(session.adminText("settings.sso.organization", "name" to session.viewer.organizationName))
    }
    AdvancedRead(
        session, "sso", session.adminText("settings.sso.unavailable"), version = refresh,
        load = { session.get(SSO) },
    ) { status ->
        if (status.text("mode") == "local") AdvancedNotice(session.adminText("settings.sso.local"))
        else Connections(session, actions, status)
    }
}

@Composable
private fun Connections(session: AdminSession, actions: AdvancedActions, status: JSONObject) {
    AdvancedText(session.adminText("settings.sso.uoaHome"))
    if (status.optBoolean("canManage")) AdvancedButton(
        if (actions.busy == null) session.adminText("settings.sso.manage")
        else session.adminText("settings.sso.opening"),
        variant = NessieButtonVariant.Primary, loading = actions.busy != null,
    ) {
        actions.run("manage", session.adminText("settings.sso.openFailed"), exactly = true, recover = {
            if (advancedCode(it) == "SSO_MANAGEMENT_REAUTH_REQUIRED") session.adminText("settings.sso.reauthRequired")
            else null
        }) {
            val address = session.post("$SSO/management-continuation").text("managementUrl")
            check(address.startsWith("https://"))
            session.openExternal(address)
        }
    } else AdvancedNotice(session.adminText("settings.sso.ownerManages"))
    AdvancedOutcome(actions)
    val connections = status.rows("connections")
    if (connections.isEmpty()) NessieEmptyState(session.adminText("settings.sso.empty"))
    else NessieSection(title = session.adminText("settings.sso.connectionTitle")) {
        connections.forEach { connection ->
            key(connection.id) {
                NessieListRow(
                    connection.text("displayName"), subtitleLines = 3,
                    subtitle = session.adminText("settings.sso.states." + connection.text("status")),
                )
            }
        }
    }
    NessieSection(title = session.adminText("settings.sso.requiredTitle")) {
        NessieListRow(session.adminText("settings.sso.enforcement." + status.text("enforcement")), titleLines = 4)
    }
}
