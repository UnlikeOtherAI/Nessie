package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** `/admin/apps/:slug`: what one app is, how to connect it, its accounts, who may use it and how it is run. */
@Composable
internal fun AppDetailPage(session: AdminSession, slug: String) {
    var app by remember { mutableStateOf<JSONObject?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var notFound by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    var chosen by rememberSaveable { mutableStateOf("") }
    var connecting by remember { mutableStateOf(false) }
    var connectScope by remember { mutableStateOf("user") }
    var reconnect by remember { mutableStateOf<JSONObject?>(null) }
    var curating by remember { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(false) }
    val connect = { scope: String, account: JSONObject? ->
        connectScope = scope
        reconnect = account
        connecting = true
    }
    LaunchedEffect(slug, turn) {
        failure = null
        try {
            app = session.get("/api/v1/integrations/apps/${segment(slug)}")
            notFound = false
            if (!opened && session.query["connect"] == "true") connect("user", null)
            opened = true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if ((error as? PageFailure)?.code == "HTTP_404") {
                notFound = true
                app = null
            } else {
                failure = session.appsError(error)
            }
        }
    }
    val shown = app
    AdminScreen(
        session.page, shown?.appsText("displayName") ?: session.adminText("apps.detail.app"),
        onRefresh = { turn++ },
    ) {
        val message = failure
        if (shown != null) {
            AppDetailContent(
                session, shown, chosen, onChoose = { chosen = it }, onConnect = connect,
                onCurate = { curating = true }, onChanged = { turn++ },
            )
        } else if (notFound) {
            NessieEmptyState(session.adminText("apps.detail.notFound"), icon = NessieIconName.Search)
        } else if (message != null) {
            NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        } else {
            NessieSpinner()
        }
    }
    NessieSheet(
        session.adminText("apps.app.connect"), connecting, { connecting = false }, size = NessieSheetSize.Large,
    ) {
        if (shown != null) {
            AppConnectFlow(session, shown, connectScope, reconnect) {
                connecting = false
                reconnect = null
                turn++
            }
        }
    }
    NessieSheet(
        session.adminText("apps.curation.edit"), curating, { curating = false }, size = NessieSheetSize.Large,
    ) {
        if (shown != null) {
            AppCurationSheet(session, shown.id, shown.text("displayName")) {
                curating = false
                turn++
            }
        }
    }
}

private fun isDeepCrm(app: JSONObject) = app.text("slug") == "deep-crm" && app.optBoolean("managedByIntegration")

private fun appTabs(session: AdminSession, app: JSONObject): List<NessieTab<String>> {
    val list = mutableListOf(NessieTab("about", session.adminText("apps.detail.overview")))
    if (app.appsText("integrationPath") != null) return list
    if (!isDeepCrm(app) && app.appsBool("availableForNewConnections") != false) {
        list.add(NessieTab("connect", session.adminText("apps.app.connect")))
    }
    val accounts = app.rows("connections").size
    if (accounts > 0) {
        list.add(NessieTab("accounts", session.adminText("apps.detail.accountCount"), accounts))
    }
    list.add(NessieTab("agents", session.adminText("apps.detail.agents"), app.rows("agentsWithAccess").size))
    if (session.viewer.isOwnerOrAdmin || app.optBoolean("canEditTransport")) {
        list.add(NessieTab("manage", session.adminText("apps.app.manage")))
    }
    return list
}

@Composable
private fun AppDetailContent(
    session: AdminSession, app: JSONObject, chosen: String, onChoose: (String) -> Unit,
    onConnect: (String, JSONObject?) -> Unit, onCurate: () -> Unit, onChanged: () -> Unit,
) {
    val deepCrm = isDeepCrm(app)
    val tabs = appTabs(session, app)
    val wanted = chosen.ifEmpty { session.query["tab"] ?: "about" }
    val tab = if (tabs.any { it.value == wanted }) wanted else "about"
    AppDetailHeader(session, app)
    if (app.text("slug") != "deep-water" && !deepCrm) {
        AppPrimaryAction(session, app, onConnect = { onConnect("user", null) }, onChoose = onChoose)
    }
    if (app.optBoolean("canCurate")) {
        AppsAction(session.adminText("apps.curation.edit"), onClick = onCurate)
    }
    if (tabs.size > 1) NessieTabStrip(tab, onChoose, tabs)
    if (deepCrm) AppCrmReadiness(session) { onChoose("agents") }
    when (tab) {
        "connect" -> AppSetupTab(session, app) { onConnect(it, null) }
        "accounts" -> AppAccountsTab(
            session, app, onReconnect = { onConnect("user", it) }, onConnect = { onConnect("user", null) },
            onChanged = onChanged,
        )
        "agents" -> AppAgentsTab(session, app, deepCrm)
        "manage" -> AppManageTab(session, app, deepCrm, onChanged)
        else -> AppAboutTab(session, app, deepCrm)
    }
}

@Composable
private fun AppPrimaryAction(
    session: AdminSession, app: JSONObject, onConnect: () -> Unit, onChoose: (String) -> Unit,
) {
    fun blocked(reason: String) =
        if (app.appsBool("availableForNewConnections") == false && app.text("appSource") == "nessie_catalog") {
            session.adminText("apps.catalog.unavailableForNewConnections")
        } else {
            reason
        }
    val action = AppsCard.action(session, app)
    if (action == null) {
        AppsCard.unavailableReason(session, app)?.let {
            NessiePageMargin { NessieNotice(blocked(it), tone = NessieTone.Warning) }
        }
        return
    }
    when (val kind = action.kind) {
        is AppsCardKind.Connect ->
            AppsAction(action.label, variant = NessieButtonVariant.Primary, onClick = onConnect)
        is AppsCardKind.Open -> if (kind.target != AppsCard.path(app)) {
            AppsAction(action.label, variant = NessieButtonVariant.Primary) {
                if (kind.target == AppsCard.path(app, "accounts")) onChoose("accounts")
                else session.open(kind.target)
            }
        }
        is AppsCardKind.Disabled ->
            NessiePageMargin { NessieNotice(blocked(kind.reason), tone = NessieTone.Warning) }
    }
}

/** The app's provider and description, its state, and how far it has been reviewed. */
@Composable
private fun AppDetailHeader(session: AdminSession, app: JSONObject) {
    val summary = when (app.text("slug")) {
        "odoo" -> session.adminText("apps.integrations.items.odoo.description")
        "google-analytics" -> session.adminText("apps.integrations.items.google-analytics.description")
        else -> app.appsText("longDescription") ?: app.text("shortDescription")
    }
    val trust = AppsCard.trustLabel(session, app)
    val tools = app.obj("capabilities").rows("tools").size
    val count = if (tools > 0) tools else app.optInt("toolCount")
    val approval = app.optJSONObject("nessieApproval")
    NessieSection {
        NessieListRow(
            session.adminText(
                "apps.detail.providerLine",
                "vendor" to (app.appsText("vendor") ?: app.text("displayName")),
                "category" to AppsCard.category(session, app.text("primaryCategory")),
            ),
            subtitle = summary,
            meta = appsJoin(
                AppsCard.status(session, app)?.label, session.adminPlural("apps.app.capability", count),
            ),
            leading = AppsCard.icon(app), subtitleLines = 12,
        )
        NessieListRow(trust.label, subtitle = trust.help, subtitleLines = 6)
        if (AppsCard.trustState(app) == "reviewed" && approval != null) {
            val dates = session.adminText(
                "apps.catalog.reviewDates",
                "tested" to session.appsDate(approval.text("testedAt")),
                "expires" to session.appsDate(approval.text("expiresAt")),
            )
            NessieListRow(
                session.adminText("apps.catalog.reviewEvidence"),
                subtitle = (listOf(dates) + approval.appsStrings("limitations").joinToString("\n"))
                    .filter { it.isNotEmpty() }.joinToString("\n"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 12,
                onClick = { session.openExternal(approval.text("evidenceUrl")) },
            )
        }
    }
}
