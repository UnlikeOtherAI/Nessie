package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val newsletterApi = "$clientMarketingApi/newsletter"
internal const val newsletterHome = "/comms/newsletter"

internal fun newsletterCopy(session: PageSession, key: String, vararg args: Pair<String, Any?>) =
    session.copy.text("ClientsNewsletter", key, *args)

@Composable
internal fun NewsletterPage(session: PageSession) {
    if (!session.clientMarketingScope()) return
    val parts = session.uri.pathSegments
    if (parts.getOrNull(2) == "forms") {
        FormsPage(session)
        return
    }
    val id = segment(parts.getOrNull(3).orEmpty())
    val tab = when {
        id.isEmpty() && session.clientsParam("newForm") == "1" -> "forms"
        id.isEmpty() && session.clientsParam("new") == "1" -> "campaigns"
        else -> session.clientsParam("tab").ifEmpty { "campaigns" }
    }
    val actions = rememberActions()
    val path = "$newsletterApi/campaigns/$id"
    val endpoint = if (id.isNotEmpty()) path else when (tab) {
        "settings" -> "$newsletterApi/settings"
        "forms" -> "$newsletterApi/forms"
        else -> "$newsletterApi/campaigns"
    }
    val read = readPage(session.route.address, actions.version) { session.get(endpoint) }
    // Replace the editor only after an explicitly confirmed, successful read.
    // Background refreshes must not reset an in-progress edit.
    var replacement by remember(path, read.value) { mutableStateOf<JSONObject?>(null) }
    var edition by remember(path) { mutableIntStateOf(0) }
    val title = (replacement ?: read.value)?.takeIf { id.isNotEmpty() }?.clientMarketingLabel()?.ifEmpty { null }
        ?: newsletterCopy(session, "home.title")
    val editing = parts.getOrNull(4) == "content"
    // As on the web: every 4 seconds while something is going out, every 30 for figures still coming in.
    val seconds = read.value?.let { newsletterInterval(id, tab, editing, it) } ?: 0
    LaunchedEffect(path, tab, seconds) {
        while (seconds > 0) {
            kotlinx.coroutines.delay(seconds * 1_000L)
            if (actions.busy == null) actions.refresh()
        }
    }
    val exit = remember(session.route.owner, path) { NewsletterExit() }
    // Another address reads its pictures again: a logo or a picture may have been put there in between.
    val pictures = remember(session.route.owner, session.route.address, LocalGrantRevision.current) {
        NewsletterPictures()
    }
    ClientMarketingScreen(session, title, newsletterCopy(session, "campaign.notFound"), actions, read,
        keepDuringRefreshFailure = editing, onBack = { exit.back(session) }, bottomBar = exit.bar) {
        val data = read.value ?: return@ClientMarketingScreen
        val settled = !read.loading && !read.failed
        CompositionLocalProvider(LocalNewsletterPictures provides pictures) {
            when {
                id.isEmpty() -> NewsletterHome(session, tab, data, actions)
                editing -> key(path, edition) {
                    NewsletterContent(session, path, id, replacement ?: data, actions, exit, settled) {
                        replacement = it
                        edition++
                    }
                }
                else -> NewsletterCampaign(session, path, id, data, actions)
            }
        }
    }
}

private fun newsletterInterval(id: String, tab: String, editing: Boolean, data: JSONObject): Int = when {
    editing -> 0
    id.isNotEmpty() -> when (data.text("status")) {
        "sending" -> 4
        "sent" -> 30
        else -> 0
    }
    tab == "campaigns" -> if (data.rows("campaigns").any { it.text("status") == "sending" }) 4 else 30
    else -> 0
}

@Composable
private fun NewsletterHome(session: PageSession, tab: String, data: JSONObject, actions: PageActions) {
    val tabs = listOf("campaigns" to "home.title", "performance" to "home.titles.performance",
        "forms" to "home.titles.forms", "settings" to "home.titles.settings")
    ClientMarketingChoice(newsletterCopy(session, "home.title"), tab, tabs.map {
        it.first to newsletterCopy(session, it.second)
    }) { session.open(clientMarketingQuery(newsletterHome, "tab" to it)) }
    when (tab) {
        "settings" -> NewsletterSettings(session, data, actions)
        "performance" -> NewsletterPerformance(session, data.rows("campaigns"))
        "forms" -> {
            var creating by remember(session.route.address) { mutableStateOf(session.clientsParam("newForm") == "1") }
            PageButton(newsletterCopy(session, "forms.newForm"), actions.busy == null) { creating = !creating }
            if (creating) FormCreate(session, signup = true, actions = actions)
            val forms = data.rows("forms")
            if (forms.isEmpty() && !creating) NessieEmptyState(newsletterCopy(session, "forms.firstTime.body"))
            val lists = readPage("newsletter-form-lists", actions.version) {
                session.get("$clientMarketingApi/contact-lists").rows("lists")
            }
            // Newest first, as the web lists them.
            val newest = forms.sortedWith(compareByDescending<JSONObject> { it.text("createdAt") }.thenBy { it.id })
            NessieSection {
                for (form in newest) key(form.id) { NewsletterSignupFormRow(session, form, lists.value) }
            }
        }
        else -> {
            val statuses = listOf("all", "draft", "scheduled", "sent")
            var creating by remember(session.route.address) { mutableStateOf(session.clientsParam("new") == "1") }
            var query by remember(session.route.address) { mutableStateOf(session.clientsParam("q")) }
            var filter by remember(session.route.address) {
                mutableStateOf(session.clientsParam("status").takeIf { it in statuses } ?: "all")
            }
            PageButton(newsletterCopy(session, "home.newCampaign")) { creating = !creating }
            val campaigns = data.rows("campaigns")
            if (creating) NewsletterCreate(session, campaigns, actions)
            ClientMarketingField(newsletterCopy(session, "home.search"), query, { query = it })
            fun matches(row: JSONObject, wanted: String): Boolean {
                val status = row.text("status")
                return wanted == "all" || status == wanted || (wanted == "sent" && status == "sending")
            }
            val integer = java.text.NumberFormat.getIntegerInstance(session.copy.locale)
            ClientMarketingChoice(newsletterCopy(session, "home.filterLabel"), filter,
                statuses.map { wanted ->
                    wanted to newsletterCopy(session, "home.filters.$wanted") +
                        " (" + integer.format(campaigns.count { matches(it, wanted) }) + ")"
                }) { filter = it }
            val lists = readPage("newsletter-home-lists", actions.version) {
                session.get("$clientMarketingApi/contact-lists").rows("lists")
            }
            val needle = query.trim()
            val shown = campaigns.filter {
                matches(it, filter) &&
                    (it.clientMarketingLabel().contains(needle, true) || it.text("subject").contains(needle, true))
            }.sortedWith(compareByDescending<JSONObject> {
                it.text("sentAt").ifEmpty { it.text("scheduledFor") }.ifEmpty { it.text("updatedAt") }
            }.thenBy { it.id })
            if (shown.isEmpty()) NessieEmptyState(newsletterCopy(session,
                if (campaigns.isEmpty()) "home.firstTime.body" else "home.noMatch"))
            NessieSection {
                for (row in shown) key(row.id) { NewsletterCampaignRow(session, row, lists.value) }
            }
        }
    }
}

@Composable
private fun NewsletterCreate(session: PageSession, campaigns: List<JSONObject>, actions: PageActions) {
    val options = readPage("newsletter-create", actions.version) {
        session.get("$clientMarketingApi/contact-lists").rows("lists") to
            session.get("$newsletterApi/templates").rows("templates")
    }
    var title by remember { mutableStateOf("") }
    var chosen by remember(session.route.address) { mutableStateOf<String?>(null) }
    var start by remember { mutableStateOf(NewsletterStart()) }
    ClientMarketingField(newsletterCopy(session, "new.name"), title, { title = it.take(120) })
    val (lists, templates) = options.value ?: run {
        if (options.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        else NessieSpinner(label = session.copy("Loading…"))
        return
    }
    val choices = lists.clientMarketingOptions()
    val list = newsletterAudience(session.clientsParam("list"), chosen, choices)
    ClientMarketingChoice(newsletterCopy(session, "new.list"), list,
        listOf("" to newsletterCopy(session, "new.listLater")) + choices) { chosen = it }
    NewsletterStartPicker(session, actions, templates, campaigns, start) { start = it }
    PageButton(newsletterCopy(session, "new.create"), title.isNotBlank() && actions.busy == null) {
        val selected = start
        val name = title.trim()
        val listId = list.ifEmpty { null }
        actions.newsletter(session, "create") {
            val rendered = selected.materialize(session)
            val source = if (rendered.has("document"))
                clientMarketingBody("kind" to "content", "content" to rendered.getJSONObject("document")) else rendered
            val result = session.post("$newsletterApi/campaigns", clientMarketingBody(
                "name" to name, "listId" to listId, "start" to source,
            ))
            require(result.id.isNotEmpty())
            if (rendered.has("subject")) {
                try {
                    session.exchange("$newsletterApi/campaigns/${segment(result.id)}", "PATCH",
                        JSONObject(rendered, arrayOf("subject", "previewText")))
                } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
                catch (_: Exception) {
                    // The campaign exists. Open it so retrying the edit cannot create another one.
                    session.open("$newsletterHome/campaigns/${segment(result.id)}/content")
                    return@newsletter
                }
            }
            session.open("$newsletterHome/campaigns/${segment(result.id)}")
        }
    }
}

/** Returns whether the visible text still differs from the saved field, including a refused save. */
@Composable
internal fun NewsletterSavedField(
    session: PageSession,
    label: String,
    initial: String,
    limit: Int,
    actions: PageActions,
    group: String? = null,
    save: (String) -> Unit,
): Boolean {
    var value by remember(initial) { mutableStateOf(initial) }
    val title = listOfNotNull(group, label).joinToString(" · ") { newsletterCopy(session, it) }
    ClientMarketingField(title, value, { value = it.take(limit) })
    if (value != initial) PageButton(newsletterCopy(session, "native.save"), actions.busy == null) { save(value.trim()) }
    return value.trim() != initial.trim()
}

@Composable
private fun NewsletterSettings(session: PageSession, data: JSONObject, actions: PageActions) {
    fun save(field: String, value: Any?) {
        actions.newsletter(session, field) {
            session.exchange("$newsletterApi/settings", "PUT", clientMarketingBody(field to value))
            actions.refresh()
        }
    }
    NewsletterTeamOptions(session, data, actions, ::save)
    val senders = readPage("newsletter-sending", actions.version) {
        session.get("$newsletterApi/senders").rows("senders")
    }
    val addresses = senders.value?.let { rows ->
        if (rows.isEmpty()) newsletterCopy(session, "settings.sending.noAddresses")
        else rows.joinToString(" · ") { it.text("address") }
    }
    ClientMarketingLink(newsletterCopy(session, "settings.sending.from"), addresses) {
        session.open("/admin/email-addresses")
    }
    NewsletterSavedField(session, "settings.sending.address", data.text("postalAddress"), 500, actions) {
        save("postalAddress", it)
    }
    val alerts = readPage("newsletter-alerts", actions.version) { session.get("$newsletterApi/subscriber-alerts") }
    val alert = alerts.value
    if (alerts.failed) NessieErrorState(newsletterCopy(session, "settings.subscriberAlerts.loadFailed"),
        onRetry = actions::refresh)
    if (alert != null) {
        fun update(field: String, value: String?) {
            val dropUnavailable = alert.optBoolean("agentUnavailable") &&
                (field == "channel" || alert.text("channel") != "notification")
            actions.newsletter(session, field) {
                session.exchange("$newsletterApi/subscriber-alerts", "PATCH", clientMarketingBody(
                    "agentId" to if (dropUnavailable) JSONObject.NULL else alert.opt("agentId"),
                    "channel" to alert.text("channel"),
                    "cadence" to alert.text("cadence"), "timezone" to java.util.TimeZone.getDefault().id,
                ).put(field, value ?: JSONObject.NULL))
                actions.refresh()
            }
        }
        val prefix = "settings.subscriberAlerts."
        ClientMarketingChoice(newsletterCopy(session, prefix + "delivery"), alert.text("channel"),
            listOf("off", "notification", "email").map { it to newsletterCopy(session, prefix + it) }) {
            update("channel", it)
        }
        if (alert.text("channel") == "notification") {
            val senders = readPage("alert-agents", actions.version) {
                session.get("$newsletterApi/subscriber-alerts/agents").rows("agents")
            }
            if (senders.failed) NessieErrorState(newsletterCopy(session, prefix + "loadFailed"), onRetry = actions::refresh)
            senders.value?.let {
                ClientMarketingChoice(newsletterCopy(session, prefix + "agent"), alert.text("agentId"),
                    listOf("" to newsletterCopy(session, prefix + "personalAssistant")) + it.clientMarketingOptions()) { id ->
                    update("agentId", id.ifEmpty { null })
                }
            }
            if (alert.optBoolean("agentUnavailable")) PageNote(newsletterCopy(session, prefix + "agentUnavailable"))
        }
        if (alert.text("channel") == "email" && alert.optBoolean("emailUnavailable")) {
            PageNote(newsletterCopy(session, prefix + "emailUnavailable"))
        }
        if (alert.text("channel") != "off") {
            ClientMarketingChoice(newsletterCopy(session, prefix + "frequency"), alert.text("cadence"),
                listOf("immediate", "daily", "weekly").map { it to newsletterCopy(session, prefix + it) }) {
                update("cadence", it)
            }
            val window = if (alert.text("channel") == "email") "deliveryWindow" else "notificationWindow"
            PageNote(newsletterCopy(session, prefix + window, "timezone" to alert.text("timezone")))
        }
    }
    val agents = readPage("newsletter-agents", actions.version) {
        session.get("$newsletterApi/agents").rows("agents")
    }
    if (agents.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    agents.value?.let {
        ClientMarketingChoice(newsletterCopy(session, "settings.followUp.default"),
            data.obj("followUp").text("defaultAgentId"),
            listOf("" to newsletterCopy(session, "settings.followUp.nobody")) + it.clientMarketingOptions()) { id ->
            save("defaultAgentId", id.ifEmpty { null })
        }
        val lists = readPage("follow-up-lists", actions.version) { session.get("$clientMarketingApi/contact-lists").rows("lists") }
        if (lists.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        val followUp = data.obj("followUp")
        val choices = it.clientMarketingOptions()
        val fallback = choices.find { choice -> choice.first == followUp.text("defaultAgentId") }?.second
            ?: newsletterCopy(session, "settings.followUp.nobody")
        val inherited = newsletterCopy(session, "settings.followUp.sameAsDefault", "name" to fallback)
        for ((id, title) in lists.value.orEmpty().clientMarketingOptions()) key(id) {
            ClientMarketingChoice(title, followUp.obj("byList").text(id), listOf("" to inherited) + choices) { agent ->
                actions.newsletter(session, "list-agent") {
                    session.exchange("$newsletterApi/settings/list-agents/${segment(id)}", "PUT",
                        clientMarketingBody("agentId" to agent.ifEmpty { null }))
                    actions.refresh()
                }
            }
        }
    }
}
