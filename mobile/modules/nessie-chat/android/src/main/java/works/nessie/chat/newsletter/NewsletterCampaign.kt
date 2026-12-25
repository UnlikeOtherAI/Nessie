package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun NewsletterCampaign(
    session: PageSession,
    path: String,
    id: String,
    data: JSONObject,
    actions: PageActions,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val route = "$newsletterHome/campaigns/$id"
    val status = data.text("status")
    val sender = data.obj("sender")
    var confirm by remember(path, status) { mutableStateOf("") }
    val draft = status == "draft"
    val setup = draft || status == "scheduled"
    val sent = status == "sent"
    val detail = readPageWithPolicy(path to status, actions.version, clearOnAccessLoss = true) {
        if (setup) clientMarketingBody(
            "lists" to session.get("$clientMarketingApi/contact-lists").optJSONArray("lists"),
            "senders" to session.get("$newsletterApi/senders").optJSONArray("senders"),
            "agents" to session.get("$newsletterApi/agents").optJSONArray("agents"),
            "settings" to session.get("$newsletterApi/settings"),
        ) else if (sent) session.get("$path/report")
        else if (status in listOf("paused", "sending")) session.get("$path/send-authorization")
        else JSONObject()
    }
    val lists = if (sent) readPageWithPolicy("report-lists" to path, actions.version, clearOnAccessLoss = true) {
        session.get("$clientMarketingApi/contact-lists").rows("lists")
    } else null
    val listName = (lists?.value ?: detail.value?.rows("lists"))?.firstOrNull { it.id == data.text("listId") }
        ?.clientMarketingLabel() ?: label("resend.theList")
    NessiePageHeader(data.clientMarketingLabel(), subtitle = label("status.$status"))
    if (status == "sending" || sent) NewsletterSendLine(session, data, listName)
    if (detail.failed || lists?.failed == true) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    val original = segment(data.obj("resend").text("of"))
    if (original.isNotEmpty() && original != id) PageButton(label("report.isResendOf")) {
        session.open("$newsletterHome/campaigns/$original")
    }
    if (setup) {
        NewsletterSetup(session, path, route, data, detail.value, actions) { confirm = it }
    } else {
        if (data.text("subject").isNotBlank()) PageNote(data.text("subject"))
        val tab = if (session.clientsParam("tab") == "recipients") "recipients" else "overview"
        NessiePageMargin {
            NessieSegmentedControl(label("home.title"), tab, { next ->
                if (next != tab) session.open(clientsQuery(route, session.clientsQueryValues() + ("tab" to next)))
            }, listOf("overview", "recipients").map { NessieOption(it, label("report.tabs.$it")) })
        }
        if (tab == "recipients") NewsletterPeople(session, path, false, data.optJSONObject("counts"), actions)
        else NewsletterCampaignMetrics(session, data, detail.value, actions)
        if (status in listOf("paused", "sending")) detail.value?.let { authorization ->
            val paused = data.obj("paused")
            val reason = paused.text("reason")
            if (authorization.text("status") == "required") {
                PageNote(label("resume.required"))
                PageButton(label("resume.action"), actions.busy == null && authorization.optInt("pendingRecipients") > 0 &&
                    !authorization.optBoolean("deliveryInProgress") && sender.text("connectionId").isNotBlank()) {
                    confirm = "resume"
                }
            } else if (authorization.text("status") != "active") PageNote(label("resume.unavailable"))
            else if (reason.isNotEmpty()) {
                PageNote(newsletterCopy(session, "report.paused.$reason", "when" to session.copy.date(paused.text("until"))))
                if (reason == "senderUnavailable") NewsletterSenderLink(session)
            } else PageNote(label("report.goingOut"))
        }
        val resend = detail.value?.obj("resendAudience")
        if (status == "sent" && resend != null && resend.optInt("newPeople") + resend.optInt("unopened") > 0) {
            PageButton(label("actions.resend"), actions.busy == null) { confirm = "resend" }
        }
    }
    PageButton(label("actions.viewEmail"), data.optBoolean("hasContent")) { session.open("$route/content?preview=1") }
    PageButton(label("actions.duplicate"), actions.busy == null) { confirm = "duplicate" }
    if (draft) PageButton(label("actions.delete"), actions.busy == null) { confirm = "delete" }
    if (confirm.isNotEmpty()) NewsletterCampaignAction(session, path, data, detail.value, listName, confirm, actions, {
        confirm = ""
    })
}

@Composable
private fun NewsletterCampaignMetrics(
    session: PageSession,
    data: JSONObject,
    report: JSONObject?,
    actions: PageActions,
) {
    val counts = data.obj("counts")
    val totals = NewsletterMetrics(counts)
    val integer = java.text.NumberFormat.getIntegerInstance(session.copy.locale)
    val percent = session.newsletterPercent()
    val completed = parseTime(data.text("completedAt")) ?: parseTime(data.text("sentAt"))
    val fresh = totals.opened == 0 && totals.clicked == 0 && totals.left == 0 && completed != null &&
        System.currentTimeMillis() - completed.time in 0 until 86_400_000L
    val recipients = counts.optInt("recipients")
    fun label(key: String, vararg fields: Pair<String, Any?>) = newsletterCopy(session, key, *fields)
    val sent = data.text("status") == "sent"
    val campaigns = if (sent) readPageWithPolicy("campaigns" to data.id, actions.version, clearOnAccessLoss = true) {
        session.get("$newsletterApi/campaigns").rows("campaigns")
    } else null
    val previous = campaigns?.value?.filter { it.text("status") == "sent" }?.map { NewsletterMetrics(it.obj("counts")) }
    if (campaigns?.failed == true) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    NessieSection(title = label("report.tabs.overview")) {
        if (!sent) {
            val progress = label("status.sentSoFar", "sent" to integer.format(totals.sent), "total" to integer.format(recipients))
            PageNote(progress)
            NessieProgressBar((totals.sent + counts.optInt("failed")).toFloat() / maxOf(1, recipients), progress)
            val failed = counts.optInt("failed")
            if (failed > 0) PageNote(newsletterCount(session, "report.failedSoFar", failed))
        } else if (fresh) PageNote(label("report.justSent"))
        else {
            for (field in listOf("opened", "clicked")) {
                NessieValueRow(label("outcomes.$field"), percent.format(totals.rate(field)))
                previous?.let { sentCampaigns ->
                    val average = sentCampaigns.averageRate(field)
                    PageNote(label("report." + totals.comparison(field, average), "average" to percent.format(average)))
                }
            }
            NessieValueRow(label("outcomes.bounced"), integer.format(totals.bounced))
            PageNote(label("report.bouncedDetail", "rate" to percent.format(totals.rate("bounced"))))
            NessieValueRow(label("outcomes.unsubscribed"), integer.format(totals.left))
            PageNote(label(if (totals.left == 0) "report.nobodyLeft" else "report.leftDetail",
                "fromList" to integer.format(counts.optInt("unsubscribedList")),
                "all" to integer.format(counts.optInt("unsubscribedAll"))))
        }
        NessieValueRow(label("report.delivered"), label("report.deliveredValue",
            "count" to integer.format(totals.delivered), "total" to integer.format(recipients)))
        if (counts.optInt("failed") > 0) NessieValueRow(label("report.failed"), integer.format(counts.optInt("failed")))
        val skipped = report?.optJSONObject("skipped") ?: JSONObject()
        val reasons = skipped.keys().asSequence().filter { skipped.optInt(it) > 0 }.sorted().toList()
        if (sent && reasons.isNotEmpty()) PageNote(label("report.leftOut") + ": " + newsletterCount(
            session, "report.leftOutValue", reasons.sumOf { skipped.optInt(it) },
            "reasons" to reasons.joinToString(" · ") { newsletterCount(session, "skipped.$it", skipped.optInt(it)) }))
    }
    val links = report?.rows("links").orEmpty()
    if (links.isNotEmpty()) NessieSection(title = label("report.links")) {
        links.forEach { link ->
            val url = link.text("url")
            NessieListRow(link.text("label").ifEmpty { url }, subtitle = url.takeIf { link.text("label").isNotEmpty() },
                subtitleLines = Int.MAX_VALUE)
            NessieValueRow(label("report.peopleClicked"), integer.format(link.optInt("clickedUnique")))
            NessieValueRow(label("report.totalClicks"), integer.format(link.optInt("clicksTotal")))
        }
    }
    report?.obj("unsubscribeReasons")?.let { reasons ->
        val present = reasons.keys().asSequence().filter { reasons.optInt(it) > 0 }.toList()
        if (present.isNotEmpty()) NessieSection(title = newsletterCopy(session, "report.reasons")) {
            for (reason in present) NessieValueRow(newsletterCopy(session, "reasons.$reason"), reasons.optInt(reason).toString())
        }
    }
    if (!sent) return
    val agent = readPageWithPolicy("report-agent" to data.id, actions.version, clearOnAccessLoss = true) {
        val selected = data.text("agentId").ifEmpty {
            session.get("$newsletterApi/settings").followUpFor(data, "").agentId
        }
        if (selected.isEmpty()) "" else session.get("$newsletterApi/agents").rows("agents")
            .firstOrNull { it.id == selected }?.clientMarketingLabel().orEmpty()
    }
    if (agent.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    agent.value?.let { name ->
        if (name.isEmpty()) PageNote(label("report.noFollowUp"))
        else PageNote(label("report.followUpLine", "name" to name))
    }
    val followUp = report?.optJSONObject("followUpConversation")
    val channel = segment(followUp?.text("channelId").orEmpty())
    val thread = segment(followUp?.text("threadId").orEmpty())
    if (channel.isNotEmpty() && thread.isNotEmpty()) {
        val name = agent.value?.takeIf { it.isNotBlank() } ?: label("setup.followUp.title")
        PageButton(label("report.openConversation", "name" to name)) {
            session.open("/channels/$channel/threads/$thread")
        }
    } else if (report != null && !agent.value.isNullOrEmpty()) PageNote(label("report.notToldYet"))
    val resends = campaigns?.value.orEmpty().filter {
        it.id.isNotBlank() && it.id != data.id && it.obj("resend").text("of") == data.id
    }
    if (resends.isNotEmpty()) NessieSection(title = label("report.resends")) {
        for (child in resends) ClientMarketingLink(child.clientMarketingLabel()) {
            session.open("$newsletterHome/campaigns/${segment(child.id)}")
        }
    }
    val hours = report?.rows("firstDay").orEmpty()
    if (!fresh && hours.isNotEmpty()) NessieSection(title = label("report.firstDay")) {
        // The web's `FirstDayChart`: opens and clicks hour by hour.
        NessiePageMargin {
            NessieSeriesChart(
                label("report.firstDay"),
                hours.map { newsletterCount(session, "report.hourTick", it.optInt("hour")) },
                listOf("opens" to NessieTone.Accent, "clicks" to NessieTone.Success).map { (field, tone) ->
                    NessieChartSeries(label("report.$field"), NessieChartTone.Status(tone),
                        hours.map { it.optInt(field).toDouble() })
                },
                shape = NessieSeriesShape.Area, curve = NessieSeriesCurve.Smooth,
                placeNames = hours.map { newsletterCount(session, "report.hourAfter", it.optInt("hour")) },
            )
        }
    }
}

/** When it went out, or since when it has been going out, to how many and on which list. */
@Composable
private fun NewsletterSendLine(session: PageSession, data: JSONObject, listName: String) {
    val sent = data.text("status") == "sent"
    val moment = session.copy.date(data.text("sentAt").ifEmpty { data.text("updatedAt") })
    PageNote(newsletterCount(session, if (sent) "report.sentLine" else "report.sendingLine",
        data.obj("counts").optInt("recipients"), "when" to moment, "list" to listName))
}
