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
    val tab = session.uri.getQueryParameter("tab") ?: "campaigns"
    val actions = rememberActions()
    val path = "$newsletterApi/campaigns/$id"
    val endpoint = if (id.isNotEmpty()) path else when (tab) {
        "settings" -> "$newsletterApi/settings"
        "forms" -> "$newsletterApi/forms"
        else -> "$newsletterApi/campaigns"
    }
    val read = readPage(session.route.address, actions.version) { session.get(endpoint) }
    val title = read.value?.takeIf { id.isNotEmpty() }?.clientMarketingLabel()?.ifEmpty { null }
        ?: newsletterCopy(session, "home.title")
    ClientMarketingScreen(session, title, newsletterCopy(session, "campaign.notFound"), actions, read) {
        val data = read.value ?: return@ClientMarketingScreen
        when {
            id.isEmpty() -> NewsletterHome(session, tab, data, actions)
            parts.getOrNull(4) == "content" -> NewsletterContent(session, path, id, data, actions)
            else -> NewsletterCampaign(session, path, id, data, actions)
        }
    }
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
            PageButton(newsletterCopy(session, "forms.newForm")) { session.open("$newsletterHome/forms?new=1") }
            val forms = data.rows("forms")
            if (forms.isEmpty()) NessieEmptyState(newsletterCopy(session, "forms.firstTime.body"))
            for (form in forms) ClientMarketingLink(form.clientMarketingLabel(), form.text("title")) {
                session.open("$newsletterHome/forms/${segment(form.id)}")
            }
        }
        else -> {
            var creating by remember { mutableStateOf(false) }
            var query by remember { mutableStateOf("") }
            var filter by remember { mutableStateOf("all") }
            PageButton(newsletterCopy(session, "home.newCampaign")) { creating = !creating }
            val campaigns = data.rows("campaigns")
            if (creating) NewsletterCreate(session, campaigns, actions)
            ClientMarketingField(newsletterCopy(session, "home.search"), query, { query = it })
            ClientMarketingChoice(newsletterCopy(session, "home.filterLabel"), filter,
                listOf("all", "draft", "scheduled", "sent").map {
                    it to newsletterCopy(session, "home.filters.$it")
                }) { filter = it }
            val shown = campaigns.filter {
                (filter == "all" || it.text("status") == filter) &&
                    (it.clientMarketingLabel().contains(query, true) || it.text("subject").contains(query, true))
            }
            if (shown.isEmpty()) NessieEmptyState(newsletterCopy(session,
                if (campaigns.isEmpty()) "home.firstTime.body" else "home.noMatch"))
            NessieSection {
                for (row in shown) ClientMarketingLink(row.clientMarketingLabel(),
                    newsletterCopy(session, "status." + row.text("status"))) {
                    session.open("$newsletterHome/campaigns/${segment(row.id)}")
                }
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
    var list by remember { mutableStateOf("") }
    var start by remember { mutableStateOf(NewsletterStart()) }
    ClientMarketingField(newsletterCopy(session, "new.name"), title, { title = it.take(120) })
    val (lists, templates) = options.value ?: run {
        if (options.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        else NessieSpinner(label = session.copy("Loading…"))
        return
    }
    ClientMarketingChoice(newsletterCopy(session, "new.list"), list, listOf("" to newsletterCopy(session, "new.listLater"))
        + lists.clientMarketingOptions()) { list = it }
    NewsletterStartPicker(session, actions, templates, campaigns, start) { start = it }
    PageButton(newsletterCopy(session, "new.create"), title.isNotBlank() && actions.busy == null) {
        val selected = start
        val name = title.trim()
        val listId = list.ifEmpty { null }
        actions.submit("create", newsletterCopy(session, "errors.notSaved")) {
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
                    return@submit
                }
            }
            session.open("$newsletterHome/campaigns/${segment(result.id)}")
        }
    }
}

@Composable
internal fun NewsletterSavedField(
    session: PageSession,
    label: String,
    initial: String,
    limit: Int,
    actions: PageActions,
    save: (String) -> Unit,
) {
    var value by remember(initial) { mutableStateOf(initial) }
    ClientMarketingField(newsletterCopy(session, label), value, { value = it.take(limit) })
    if (value != initial) PageButton(newsletterCopy(session, "native.save"), actions.busy == null) { save(value.trim()) }
}

@Composable
private fun NewsletterSettings(session: PageSession, data: JSONObject, actions: PageActions) {
    fun save(field: String, value: Any?) {
        actions.submit(field, newsletterCopy(session, "errors.notSaved")) {
            session.exchange("$newsletterApi/settings", "PUT", clientMarketingBody(field to value))
            actions.refresh()
        }
    }
    NewsletterTeamOptions(session, data, actions, ::save)
    NewsletterSavedField(session, "settings.sending.address", data.text("postalAddress"), 500, actions) {
        save("postalAddress", it)
    }
    val alerts = readPage("newsletter-alerts", actions.version) { session.get("$newsletterApi/subscriber-alerts") }
    val alert = alerts.value
    if (alerts.failed) NessieErrorState(newsletterCopy(session, "settings.subscriberAlerts.loadFailed"),
        onRetry = actions::refresh)
    if (alert != null) {
        fun update(field: String, value: String) {
            actions.submit(field, newsletterCopy(session, "errors.notSaved")) {
                session.exchange("$newsletterApi/subscriber-alerts", "PATCH", clientMarketingBody(
                    "agentId" to alert.opt("agentId"), "channel" to alert.text("channel"),
                    "cadence" to alert.text("cadence"), "timezone" to java.util.TimeZone.getDefault().id,
                ).put(field, value))
                actions.refresh()
            }
        }
        val prefix = "settings.subscriberAlerts."
        ClientMarketingChoice(newsletterCopy(session, prefix + "delivery"), alert.text("channel"),
            listOf("off", "notification", "email").map { it to newsletterCopy(session, prefix + it) }) {
            update("channel", it)
        }
        if (alert.text("channel") != "off") {
            ClientMarketingChoice(newsletterCopy(session, prefix + "frequency"), alert.text("cadence"),
                listOf("immediate", "daily", "weekly").map { it to newsletterCopy(session, prefix + it) }) {
                update("cadence", it)
            }
        }
    }
    val agents = readPage("newsletter-agents", actions.version) {
        session.get("$newsletterApi/agents").rows("agents")
    }
    agents.value?.let {
        ClientMarketingChoice(newsletterCopy(session, "settings.followUp.default"),
            data.obj("followUp").text("defaultAgentId"),
            listOf("" to newsletterCopy(session, "settings.followUp.nobody")) + it.clientMarketingOptions()) { id ->
            save("defaultAgentId", id.ifEmpty { null })
        }
    }
}

@Composable
private fun NewsletterPerformance(session: PageSession, campaigns: List<JSONObject>) {
    val sent = campaigns.filter { it.text("status") == "sent" }
    if (sent.isEmpty()) NessieEmptyState(newsletterCopy(session, "performance.empty"))
    else {
        val totals = sent.map { it.obj("counts") }
        val delivered = totals.sumOf { it.optInt("delivered", it.optInt("sent") - it.optInt("bounced")) }
        val measured = totals.filter { it.optInt("sent") > it.optInt("bounced") }
        fun average(metric: String) = measured.map {
            it.optInt(metric).toDouble() / (it.optInt("sent") - it.optInt("bounced"))
        }.average().takeUnless(Double::isNaN) ?: 0.0
        val formatter = java.text.NumberFormat.getPercentInstance(session.copy.locale)
        NessieSection(title = newsletterCopy(session, "home.titles.performance")) {
            NessieValueRow(newsletterCopy(session, "report.delivered"), delivered.toString())
            NessieValueRow(newsletterCopy(session, "performance.avgOpened"), formatter.format(average("opened")))
            NessieValueRow(newsletterCopy(session, "performance.avgClicked"), formatter.format(average("clicked")))
        }
        for (row in sent.sortedByDescending { it.text("sentAt") }) {
            ClientMarketingLink(row.clientMarketingLabel(), session.copy.date(row.text("sentAt"))) {
                session.open("$newsletterHome/campaigns/${segment(row.id)}")
            }
        }
    }
}
