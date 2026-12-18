package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import java.util.Locale
import works.nessie.ui.*

internal fun PageSession.clientSettings(key: String, vararg args: Pair<String, Any?>) =
    copy.text("ClientsSettings", key, *args)

@Composable
internal fun ClientSettingsPage(session: PageSession) {
    val path = session.uri.path.orEmpty()
    if (path.startsWith("/comms/profile-model/")) {
        RecordsPage(session)
        return
    }
    val actions = rememberActions()
    val title = when (path) {
        "/compose/clients-intro" -> session.copy.text("ClientsCompose", "setup.intro.title")
        "/comms/saved-replies" -> session.clientSettings("commsSavedReplies.title")
        "/comms/sales-lifecycle" -> session.clientSettings("commsOutbox.sales.title")
        "/comms/email-tracking" -> session.clientSettings("commsOutbox.tracking.title")
        "/comms/translation-settings" -> session.clientSettings("comms.translation.settingsTitle")
        "/comms/crm-settings" -> session.clientSettings("shell.adminNav.adminNavigation.items.customerRecords")
        else -> session.clientSettings("commsCrm.fields.title")
    }
    ClientsScreen(session, title, actions) {
        if (!session.clientsTeamMatches()) PageNote(session.records("detail.unavailable"))
        else when (path) {
            "/compose/clients-intro" -> ClientIntro(session)
            "/comms/saved-replies" -> ClientSavedReplies(session, actions)
            "/comms/sales-lifecycle" -> ClientSalesLifecycle(session, actions)
            "/comms/email-tracking" -> ClientEmailTracking(session, actions)
            "/comms/translation-settings" -> ClientTranslationSettings(session, actions)
            "/comms/crm-settings" -> {
                if (session.clientsParam("provider").isNotEmpty()) {
                    LaunchedEffect(session.route.owner) { session.open("/admin/apps/deep-crm") }
                }
                ClientsLink(session.clientSettings("shell.adminNav.adminNavigation.items.clientSalesLifecycle")) {
                    session.open("/comms/sales-lifecycle")
                }
                ClientsLink(session.clientSettings("shell.adminNav.adminNavigation.items.deepCrmConnection")) {
                    session.open("/admin/apps/deep-crm")
                }
            }
            else -> ClientFieldSettings(session, actions)
        }
    }
}

@Composable
private fun ClientIntro(session: PageSession) {
    fun text(key: String) = session.copy.text("ClientsCompose", "setup.intro.$key")
    PageNote(text("lead"))
    NessieSection {
        listOf("inbox", "agents", "records").forEach { point ->
            NessieListRow(title = text("$point.title"), subtitle = text("$point.body"), subtitleLines = 5)
        }
    }
    PageButton(text("trial")) { session.emit("confirm") }
    PageNote(text("trialNote"))
}

@Composable
private fun ClientEmailTracking(session: PageSession, actions: PageActions) {
    val path = "$CLIENTS_API/outbox/tracking"
    val read = readPage(session.route.owner to path, actions.version) { session.get(path) }
    fun text(key: String) = session.clientSettings("commsOutbox.tracking.$key")
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { settings ->
        val canManage = settings.optBoolean("canManage")
        NessieSwitchRow(text("label"), settings.optBoolean("enabled"), { enabled ->
            if (canManage) actions.submit("tracking", session.records("fields.loadFailed")) {
                session.clientsWrite(path, "PATCH", clientsBody("enabled" to enabled))
                actions.refresh()
            }
        }, isBusy = actions.busy != null, lockedReason = if (canManage) null else text("adminOnly"))
        PageNote(text("policy"))
    }
}

@Composable
private fun ClientTranslationSettings(session: PageSession, actions: PageActions) {
    val path = "$CLIENTS_API/translation/settings"
    val personal = readPage(session.route.owner to "translation-personal", actions.version) {
        session.get("/api/auth/me").obj("user").obj("preferences")
    }
    val team = readPage(session.route.owner to path, actions.version) { session.get(path) }
    fun text(key: String) = session.clientSettings("comms.translation.$key")
    fun name(code: String) = Locale.forLanguageTag(code).getDisplayName(session.copy.locale).ifEmpty { code }
    fun preference(key: String, value: Any) {
        actions.submit(key, session.records("fields.loadFailed")) {
            session.clientsWrite("/api/auth/me/preferences", "PATCH", clientsBody(key to value))
            actions.refresh()
        }
    }
    NessieSection(title = text("yourLanguages")) {
        ClientsRead(session, personal, actions, session.records("fields.loadFailed")) { data ->
            val raw = data.optJSONArray("clientsSpokenLanguages")
            val spoken = (0 until (raw?.length() ?: 0)).mapNotNull { raw?.optString(it) }
            val all = ("ar bn cs da de el en en-GB en-US es fi fr he hi hu id it ja ko ms nl no pl pt pt-BR " +
                "ro ru sk sv th tr uk ur vi zh zh-CN zh-TW").split(' ')
            val target = data.text("clientsTranslationLanguage").ifEmpty { data.text("language").ifEmpty { "en" } }
            PageNote(text("spokenLanguages"))
            spoken.forEach { code ->
                PageButton(session.clientSettings("comms.translation.removeLanguage", "language" to name(code)),
                    actions.busy == null) { preference("clientsSpokenLanguages", JSONArray(spoken - code)) }
            }
            ClientsPicker(text("addLanguage"), null, (all - spoken.toSet()).map { it to name(it) }
                .sortedBy { it.second }) { preference("clientsSpokenLanguages", JSONArray(spoken + it)) }
            ClientsPicker(text("readMessagesIn"), target, (spoken + target).distinct().map { it to name(it) }
                .sortedBy { it.second }) { preference("clientsTranslationLanguage", it) }
            ClientsPicker(text("defaultMode"), data.text("clientsTranslationMode").ifEmpty { "on_request" },
                listOf("off" to text("modeOff"), "on_request" to text("modeOnRequest"),
                    "automatic" to text("modeAutomatic"))) { preference("clientsTranslationMode", it) }
        }
    }
    ClientsRead(session, team, actions, session.records("fields.loadFailed")) { data ->
        if (data.optBoolean("canManage")) NessieSection(title = text("thisTeam")) {
            val tier = data.text("modelTier")
            fun save(enabled: Boolean, model: String) {
                if (model.isEmpty()) return
                actions.submit("translation-team", text("changedElsewhere")) {
                    try {
                        session.clientsWrite(path, "PATCH", clientsBody("expectedRevision" to data.optInt("revision"),
                            "enabled" to enabled, "modelTier" to model))
                    } finally {
                        if (session.active()) actions.refresh()
                    }
                }
            }
            NessieSwitchRow(text("aiTranslation"), data.optBoolean("enabled"), { save(it, tier) },
                isBusy = actions.busy != null, lockedReason = if (tier.isEmpty()) text("chooseLevelFirst") else null)
            val offers = data.rows("availableTiers")
            if (offers.isEmpty()) PageNote(text("noLevels"))
            else ClientsPicker(text("level"), tier, offers.map {
                val code = it.text("tier")
                code to listOf(session.clientSettings("modelTiers.tiers.$code.name"), it.text("displayName"),
                    it.text("providerDisplayName")).filter(String::isNotEmpty).joinToString(" · ")
            }) { save(data.optBoolean("enabled"), it) }
        }
    }
}
