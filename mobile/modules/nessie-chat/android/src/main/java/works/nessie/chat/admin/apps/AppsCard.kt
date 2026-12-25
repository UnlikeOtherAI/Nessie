package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal data class AppsCardStatus(val label: String, val detail: String, val tone: NessieTone)

internal sealed interface AppsCardKind {
    data object Connect : AppsCardKind
    data class Open(val target: String) : AppsCardKind
    data class Disabled(val reason: String) : AppsCardKind
}

internal data class AppsCardAction(val kind: AppsCardKind, val label: String)

internal data class AppsCardTrust(val label: String, val help: String, val tone: NessieTone)

/** What one app says about itself: its state, its one action and why it cannot be connected. */
internal object AppsCard {
    fun path(app: JSONObject, tab: String? = null): String {
        val id = app.appsText("slug") ?: app.id
        return "/admin/apps/${segment(id)}" + (tab?.let { "?tab=$it" } ?: "")
    }

    fun openPath(app: JSONObject): String = app.appsText("integrationPath") ?: path(app)

    fun icon(app: JSONObject): NessieRowLeading =
        NessieRowLeading.Avatar(app.text("displayName"), shape = NessieAvatarShape.Tile)

    fun category(session: AdminSession, key: String): String {
        val camel = key.split("_").filter { it.isNotEmpty() }.mapIndexed { index, part ->
            if (index == 0) part else part.replaceFirstChar { it.uppercase() }
        }.joinToString("")
        return session.adminText("apps.category.${camel}")
    }

    fun accounts(session: AdminSession, count: Int): String = session.adminPlural("apps.app.account", count)

    private fun unhealthy(session: AdminSession, app: JSONObject, single: String, several: String): String {
        val count = app.optInt("connectionCount")
        if (count > 1) return session.adminText("apps.app.capabilityStatus", "count" to count, "status" to several)
        return single
    }

    fun status(session: AdminSession, app: JSONObject): AppsCardStatus? {
        val count = app.optInt("connectionCount")
        val builtinReady = app.text("distribution") == "builtin" && app.appsText("integrationPath") == null &&
            app.text("state") == "available"
        if (builtinReady) {
            return AppsCardStatus(session.adminText("apps.app.alwaysAvailable"), "", NessieTone.Neutral)
        }
        fun of(label: String, detail: String, tone: NessieTone) = AppsCardStatus(label, detail, tone)
        return when (app.text("state")) {
            "connecting" -> of(
                session.adminText("apps.app.connecting"), session.adminText("apps.app.connectingHelp"),
                NessieTone.Accent,
            )
            "connected" -> of(
                session.adminText("apps.app.connected"), session.adminText("apps.app.connectedHelp"),
                NessieTone.Success,
            )
            "multiple_accounts" -> of(
                "${accounts(session, count)} ${session.adminText("apps.app.connected").lowercase()}",
                session.adminText("apps.app.multipleConnected", "count" to count), NessieTone.Success,
            )
            "auth_expired" -> of(
                session.adminText("apps.app.needsReconnect"),
                unhealthy(
                    session, app, session.adminText("apps.app.expiredHelp"),
                    session.adminText("apps.app.statusNeedsSignIn"),
                ),
                NessieTone.Warning,
            )
            "error" -> of(
                session.adminText("apps.app.connectionError"),
                unhealthy(
                    session, app, session.adminText("apps.app.errorHelp"),
                    session.adminText("apps.app.statusCouldNotReach"),
                ),
                NessieTone.Danger,
            )
            "paused" -> of(
                session.adminText("apps.app.turnedOff"),
                if (count > 1) session.adminText("apps.app.pausedMany", "count" to count)
                else session.adminText("apps.app.pausedHelp"),
                NessieTone.Neutral,
            )
            "disabled" -> of(session.adminText("apps.app.unavailable"), "", NessieTone.Neutral)
            "unavailable" -> of(session.adminText("apps.app.unavailableNow"), "", NessieTone.Neutral)
            else -> null
        }
    }

    fun unavailableReason(session: AdminSession, app: JSONObject): String? = when {
        app.optBoolean("managedByIntegration") -> session.adminText("apps.app.managedIntegration")
        app.optBoolean("locked") -> session.adminText("apps.app.managed")
        app.optBoolean("operatorNotEnabled") -> session.adminText("apps.app.operatorNotEnabled")
        app.text("state") == "disabled" ->
            if (app.text("trustLevel") == "blocked") session.adminText("apps.app.blocked")
            else session.adminText("apps.app.retired")
        app.text("state") == "unavailable" -> session.adminText("apps.app.unreachable")
        else -> null
    }

    private fun builtinAction(session: AdminSession, app: JSONObject, target: String): AppsCardAction? {
        if (app.optBoolean("operatorNotEnabled")) {
            return AppsCardAction(
                AppsCardKind.Disabled(session.adminText("apps.app.operatorNotEnabled")),
                session.adminText("apps.app.notAvailableYet"),
            )
        }
        val open = AppsCardKind.Open(target)
        return when (app.text("state")) {
            "available" -> AppsCardAction(open, session.adminText("apps.app.connect"))
            "auth_expired" -> AppsCardAction(open, session.adminText("apps.app.reconnect"))
            "error" -> AppsCardAction(open, session.adminText("apps.app.retry"))
            "disabled", "unavailable" -> null
            else -> AppsCardAction(open, session.adminText("apps.app.manage"))
        }
    }

    fun action(session: AdminSession, app: JSONObject): AppsCardAction? {
        app.appsText("integrationPath")?.let { return builtinAction(session, app, it) }
        if (app.text("distribution") == "builtin" && app.text("state") == "available") {
            return AppsCardAction(AppsCardKind.Open(path(app)), session.adminText("apps.app.open"))
        }
        val blocked = unavailableReason(session, app)
        val accountsTab = AppsCardKind.Open(path(app, "accounts"))
        fun act(label: String, connects: Boolean): AppsCardAction {
            if (blocked != null) return AppsCardAction(AppsCardKind.Disabled(blocked), label)
            return AppsCardAction(if (connects) AppsCardKind.Connect else accountsTab, label)
        }
        return when (app.text("state")) {
            "available" -> act(session.adminText("apps.app.connect"), true)
            "connecting" -> AppsCardAction(accountsTab, session.adminText("apps.app.finishSetup"))
            "connected", "multiple_accounts" -> AppsCardAction(accountsTab, session.adminText("apps.app.manage"))
            "paused" -> AppsCardAction(accountsTab, session.adminText("apps.app.viewAccounts"))
            "auth_expired" -> act(session.adminText("apps.app.reconnect"), false)
            "error" -> act(session.adminText("apps.app.retry"), false)
            else -> null
        }
    }

    fun kind(session: AdminSession, app: JSONObject): String? = when {
        app.optBoolean("featured") -> session.adminText("apps.app.featured")
        app.text("distribution") == "builtin" -> session.adminText("apps.app.builtIn")
        app.text("distribution") == "remote" -> session.adminText("apps.app.remote")
        else -> null
    }

    fun meta(session: AdminSession, app: JSONObject): String? {
        if (app.opt("toolCount") is Number) {
            return session.adminPlural("apps.app.capability", app.optInt("toolCount"))
        }
        return app.appsText("vendor")?.let { session.adminText("apps.app.accountByVendor", "vendor" to it) }
    }

    fun trustState(app: JSONObject): String {
        if (app.text("trustLevel") == "blocked") return "blocked"
        app.appsText("nessieApp")?.let { return if (it == "connector") "reviewed" else "made" }
        val classification = if (app.text("appSource") == "nessie_catalog") null else app.appsText("classification")
        if (app.optBoolean("nessieApproved") || classification == "nessie_approved" || classification == "checked") {
            return "reviewed"
        }
        if (app.optBoolean("madeByNessie") || classification == "nessie_made" ||
            (classification == null && app.text("trustLevel") == "nessie")
        ) {
            return "made"
        }
        return "notReviewed"
    }

    fun trustLabel(session: AdminSession, app: JSONObject): AppsCardTrust = when (trustState(app)) {
        "blocked" -> AppsCardTrust(
            session.adminText("apps.trust.blocked"), session.adminText("apps.trust.blockedHelp"), NessieTone.Danger,
        )
        "reviewed" -> AppsCardTrust(
            session.adminText("apps.trust.reviewed"),
            if (app.text("nessieApp") == "connector") session.adminText("apps.trust.reviewedListingHelp")
            else session.adminText("apps.trust.reviewedHelp"),
            NessieTone.Success,
        )
        "made" -> if (app.text("distribution") == "builtin") {
            AppsCardTrust(
                session.adminText("apps.trust.builtIn"), session.adminText("apps.trust.builtInHelp"),
                NessieTone.Accent,
            )
        } else {
            AppsCardTrust(
                session.adminText("apps.trust.made"), session.adminText("apps.trust.madeHelp"), NessieTone.Accent,
            )
        }
        else -> AppsCardTrust(
            session.adminText("apps.trust.notReviewed"), session.adminText("apps.trust.notReviewedHelp"),
            NessieTone.Neutral,
        )
    }
}

/** One app of a list: its name, what it does, its state, and the state's sentence under it. */
@Composable
internal fun AppsCardRow(
    session: AdminSession, app: JSONObject, provenance: String? = null, onConnect: () -> Unit,
) {
    val status = AppsCard.status(session, app)
    val action = AppsCard.action(session, app)
    val trust =
        if (AppsCard.trustState(app) == "notReviewed") null else AppsCard.trustLabel(session, app).label
    val line = appsJoin(
        AppsCard.category(session, app.text("primaryCategory")), AppsCard.meta(session, app),
        AppsCard.kind(session, app), trust,
    )
    NessieListRow(
        app.text("displayName"),
        subtitle = listOfNotNull(app.appsText("shortDescription"), provenance, appsJoin(line, status?.detail))
            .joinToString("\n"),
        leading = AppsCard.icon(app),
        accessory = status?.let { NessieRowAccessory.Pill(it.label, it.tone) } ?: NessieRowAccessory.Chevron,
        subtitleLines = 5,
        onClick = { session.open(AppsCard.openPath(app)) },
    )
    val kind = action?.kind
    if (action != null && (kind !is AppsCardKind.Open || kind.target != AppsCard.openPath(app))) {
        AppsAction(action.label, disabled = kind is AppsCardKind.Disabled) {
            when (kind) {
                is AppsCardKind.Connect -> onConnect()
                is AppsCardKind.Open -> session.open(kind.target)
                else -> Unit
            }
        }
    }
}
