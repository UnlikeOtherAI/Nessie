package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

@Composable
internal fun NewsletterCampaign(
    session: PageSession,
    path: String,
    id: String,
    data: JSONObject,
    actions: PageActions,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val failure = label("errors.notSaved")
    val route = "$newsletterHome/campaigns/$id"
    val status = data.text("status")
    val sender = data.obj("sender")
    val testable = sender.text("connectionId").isNotEmpty() && data.text("fromName").isNotBlank() &&
        data.text("subject").isNotBlank() && data.optBoolean("hasContent")
    val language = label("native.languageCode")
    var confirm by remember(path, status) { mutableStateOf("") }
    var notice by remember(path) { mutableStateOf("") }
    val draft = status == "draft"
    val detail = readPage(path to status, actions.version) {
        if (draft) clientMarketingBody(
            "lists" to session.get("$clientMarketingApi/contact-lists").optJSONArray("lists"),
            "senders" to session.get("$newsletterApi/senders").optJSONArray("senders"),
            "agents" to session.get("$newsletterApi/agents").optJSONArray("agents"),
            "settings" to session.get("$newsletterApi/settings"),
        ) else if (status == "sent") session.get("$path/report")
        else if (status in listOf("paused", "sending")) session.get("$path/send-authorization")
        else JSONObject()
    }
    NessiePageHeader(data.clientMarketingLabel(), subtitle = label("status.$status"))
    if (detail.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    if (notice.isNotEmpty()) PageNote(notice)
    fun patch(field: String, value: Any?) {
        actions.submit(field, failure) {
            session.exchange(path, "PATCH", clientMarketingBody(field to value))
            actions.refresh()
        }
    }
    if (draft) {
        for ((field, labelKey, limit) in listOf(Triple("name", "new.name", 120), Triple("fromName", "setup.senderName", 100),
            Triple("subject", "setup.subjectLine", 200), Triple("previewText", "setup.previewText", 200))) {
            key(field) { NewsletterSavedField(session, labelKey, data.text(field), limit, actions) { patch(field, it) } }
        }
        detail.value?.let { options ->
            if (data.isNull("resend")) ClientMarketingChoice(label("setup.recipients"), data.text("listId"),
                listOf("" to label("setup.chooseList")) + options.rows("lists").clientMarketingOptions()) {
                patch("listId", it.ifEmpty { null })
            }
            ClientMarketingChoice(label("setup.sender"), sender.text("connectionId"),
                listOf("" to label("setup.chooseSender")) + options.rows("senders").map {
                    it.text("connectionId") to it.text("address")
                }) { patch("senderConnectionId", it.ifEmpty { null }) }
            ClientMarketingChoice(label("setup.followUp.title"), data.text("agentId"),
                listOf("" to label("setup.followUp.nobody")) + options.rows("agents").clientMarketingOptions()) {
                patch("agentId", it.ifEmpty { null })
            }
            if (options.obj("settings").text("postalAddress").isBlank()) {
                PageNote(label("setup.noPostalAddress"))
                PageButton(label("setup.noPostalAddressLink")) { session.open("$newsletterHome?tab=settings") }
            }
        }
        PageButton(label(if (data.optBoolean("hasContent")) "setup.editEmail" else "setup.writeEmail")) {
            session.open("$route/content")
        }
        PageButton(label("setup.sendTest"), testable && actions.busy == null) {
            actions.submit("test", failure) {
                val result = session.post("$path/test", clientMarketingBody("language" to language))
                notice = newsletterCopy(session, "setup.testSent", "email" to result.text("sentTo"))
            }
        }
        val ready = detail.value != null && testable && (data.text("listId").isNotBlank() || !data.isNull("resend"))
        PageButton(label("setup.send"), ready && actions.busy == null) { confirm = "send" }
        PageButton(label("setup.schedule"), ready && actions.busy == null) { confirm = "schedule" }
    } else {
        PageButton(label("actions.viewEmail")) { session.open("$route/content?preview=1") }
        NewsletterCampaignMetrics(session, path, data, detail.value, actions)
        if (status == "scheduled") {
            PageNote(session.copy.date(data.text("scheduledFor")))
            PageButton(label("setup.unschedule"), actions.busy == null) { confirm = "unschedule" }
        }
        if (detail.value?.text("status") == "required" && status in listOf("paused", "sending")) {
            PageButton(label("resume.action"), actions.busy == null) { confirm = "resume" }
        }
        val resend = detail.value?.obj("resendAudience")
        if (status == "sent" && resend != null && resend.optInt("newPeople") + resend.optInt("unopened") > 0) {
            PageButton(label("actions.resend"), actions.busy == null) { confirm = "resend" }
        }
    }
    PageButton(label("actions.duplicate"), actions.busy == null) { confirm = "duplicate" }
    if (draft) PageButton(label("actions.delete"), actions.busy == null) { confirm = "delete" }
    if (confirm.isNotEmpty()) NewsletterCampaignAction(session, path, data, detail.value, confirm, actions, {
        confirm = ""
    })
}

@Composable
private fun NewsletterCampaignMetrics(
    session: PageSession,
    path: String,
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
    val previous = if (sent && !fresh) readPage("campaign-averages", actions.version) {
        session.get("$newsletterApi/campaigns").rows("campaigns").filter { it.text("status") == "sent" }
            .map { NewsletterMetrics(it.obj("counts")) }
    } else null
    NessieSection(title = label("report.tabs.overview")) {
        if (!sent) {
            val progress = label("status.sentSoFar", "sent" to integer.format(totals.sent), "total" to integer.format(recipients))
            PageNote(progress)
            NessieProgressBar((totals.sent + counts.optInt("failed")).toFloat() / maxOf(1, recipients), progress)
        } else if (fresh) PageNote(label("report.justSent"))
        else {
            for (field in listOf("opened", "clicked")) {
                NessieValueRow(label("outcomes.$field"), percent.format(totals.rate(field)))
                previous?.value?.let { campaigns ->
                    val average = campaigns.averageRate(field)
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
    val followUp = report?.obj("followUpConversation")
    val channel = segment(followUp?.text("channelId").orEmpty())
    val thread = segment(followUp?.text("threadId").orEmpty())
    if (channel.isNotEmpty() && thread.isNotEmpty()) PageButton(newsletterCopy(session, "report.openConversation",
        "name" to newsletterCopy(session, "setup.followUp.title"))) {
        session.open("/channels/$channel/threads/$thread")
    }
    if (!sent) return
    val hours = report?.rows("firstDay").orEmpty()
    if (!fresh && hours.isNotEmpty()) NessieSection(title = label("report.firstDay")) {
        val max = hours.maxOf { maxOf(it.optInt("opens"), it.optInt("clicks"), 1) }
        for (hour in hours) {
            val elapsed = android.icu.text.MeasureFormat.getInstance(session.copy.locale,
                android.icu.text.MeasureFormat.FormatWidth.WIDE).format(
                    android.icu.util.Measure(hour.optInt("hour"), android.icu.util.MeasureUnit.HOUR))
            NessieValueRow(label("report.afterSending"), elapsed)
            for (field in listOf("opens", "clicks")) {
                val value = hour.optInt(field)
                val name = label(if (field == "opens") "table.opened" else "table.clicked")
                NessieValueRow(name, integer.format(value))
                NessieProgressBar(value.toFloat() / max, "$elapsed $name " + integer.format(value),
                    tone = if (field == "opens") NessieTone.Info else NessieTone.Success)
            }
        }
    }
    var showing by remember(path) { mutableStateOf(false) }
    PageButton(newsletterCopy(session, "report.tabs.recipients")) { showing = !showing }
    if (!showing) return
    var filter by remember { mutableStateOf("all") }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var cursor by remember(filter, query, actions.version) { mutableStateOf("") }
    var earlier by remember(filter, query, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(listOf(path, filter, query, cursor), actions.version) {
        session.get(clientMarketingQuery("$path/recipients", "filter" to filter, "q" to query, "cursor" to cursor))
    }
    ClientMarketingChoice(newsletterCopy(session, "recipients.filterLabel"), filter,
        listOf("all", "opened", "unopened", "clicked", "bounced", "unsubscribed").map {
            it to newsletterCopy(session, "recipients.filters.$it")
        }) { filter = it }
    ClientMarketingField(newsletterCopy(session, "recipients.search"), search, { search = it.take(200) })
    PageButton(newsletterCopy(session, "recipients.search")) { query = search.trim() }
    if (read.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    if (read.loading) NessieSpinner(label = session.copy("Loading…"))
    val rows = (earlier + read.value?.rows("rows").orEmpty()).distinctBy { it.id }
    if (read.value != null && rows.isEmpty()) NessieEmptyState(newsletterCopy(session, "recipients.empty"))
    rows.forEach {
        NessieValueRow(it.clientMarketingLabel(), newsletterCopy(session, "outcomes." + it.text("outcome")))
    }
    val next = read.value?.obj("meta")?.text("nextCursor").orEmpty()
    if (next.isNotEmpty() && next != cursor) PageButton(newsletterCopy(session, "recipients.more")) {
        earlier = rows
        cursor = next
    }
}

@Composable
private fun NewsletterCampaignAction(
    session: PageSession,
    path: String,
    campaign: JSONObject,
    detail: JSONObject?,
    action: String,
    actions: PageActions,
    close: () -> Unit,
) {
    val resolving = action in listOf("send", "schedule")
    val failure = newsletterCopy(session, "errors.notSaved")
    var audience by remember(action, path) { mutableStateOf<JSONObject?>(null) }
    var audienceUpdatedAt by remember(action, path) { mutableStateOf("") }
    var date by remember(action, path) { mutableStateOf(Date(System.currentTimeMillis() + 3_600_000)) }
    var title by remember(action, path) {
        mutableStateOf(if (action == "duplicate") newsletterCopy(session, "duplicate.defaultName",
            "name" to campaign.clientMarketingLabel()).take(120)
        else newsletterCopy(session, "resend.subjectPrefill", "subject" to campaign.text("subject")).take(200))
    }
    var unopened by remember(action, path) { mutableStateOf(false) }
    var newPeople by remember(action, path) { mutableStateOf(false) }
    var approving by remember(action, path) { mutableStateOf(false) }
    val count = audience?.optInt("recipients") ?: 0
    val verified = audience?.text("state") == "ready" && count > 0
    if (resolving) {
        val review = audience
        if (review == null) PageButton(newsletterCopy(session, "native.checkStatus"), actions.busy == null) {
            actions.submit("audience", failure) {
                require(session.get(path).text("status") == "draft")
                var result = session.post("$path/audience", clientMarketingBody("restart" to true))
                var attempts = 0
                while (result.text("state") == "resolving" && attempts++ < 120) {
                    delay(250)
                    result = session.post("$path/audience", JSONObject())
                }
                require(result.text("state") == "ready")
                val reviewed = session.get(path)
                require(reviewed.text("status") == "draft" &&
                    reviewed.optInt("contentRevision", -1) == campaign.optInt("contentRevision", -2) &&
                    reviewed.text("subject") == campaign.text("subject") &&
                    reviewed.text("listId") == campaign.text("listId") &&
                    reviewed.obj("sender").text("connectionId") == campaign.obj("sender").text("connectionId"))
                audienceUpdatedAt = reviewed.text("updatedAt")
                audience = result
            }
        } else {
            val body = if (count == 0) "audience.nobodyOnList" else "send.body"
            PageNote(newsletterCopy(session, body, "count" to count, "subject" to campaign.text("subject"),
                "list" to campaign.obj("audience").text("label")))
        }
    }
    if (action == "schedule") NessiePageMargin {
        NessieDateField(newsletterCopy(session, "schedule.when"), date, { date = it },
            mode = NessieDateMode.DateTime, min = Date(), locale = session.copy.locale)
    }
    if (action == "duplicate" || action == "resend") {
        ClientMarketingField(newsletterCopy(session, if (action == "duplicate") "new.name" else "resend.subject"),
            title, { title = it.take(if (action == "duplicate") 120 else 200) })
    }
    if (action == "resend") {
        val available = detail?.obj("resendAudience") ?: JSONObject()
        for ((key, selected, change) in listOf(
            Triple("unopened", unopened, { value: Boolean -> unopened = value }),
            Triple("newPeople", newPeople, { value: Boolean -> newPeople = value }),
        )) {
            val eligible = available.optInt(key)
            if (eligible > 0) NessieSwitchRow(newsletterCopy(session, "resend.$key", "count" to eligible,
                "list" to campaign.obj("audience").text("label")), selected, change)
        }
    }
    val ready = when (action) {
        "send" -> verified
        "schedule" -> verified && date.after(Date())
        "duplicate" -> title.isNotBlank()
        "resend" -> title.isNotBlank() && (unopened || newPeople)
        "resume" -> detail?.text("status") == "required" && detail.optInt("pendingRecipients") > 0 &&
            !detail.optBoolean("deliveryInProgress")
        else -> true
    }
    val confirm = newsletterCopy(session, when (action) {
        "delete" -> "actions.delete"
        "unschedule" -> "setup.unschedule"
        "resend" -> "resend.keepDraft"
        else -> "$action.confirm"
    }, "count" to count)
    PageButton(confirm, ready && actions.busy == null) { approving = true }
    PageButton(newsletterCopy(session, "actions.cancel"), actions.busy == null, close)
    NessieConfirm(
        isPresented = approving,
        title = confirm,
        confirmTitle = confirm,
        cancelTitle = newsletterCopy(session, "actions.cancel"),
        onDismiss = { approving = false },
        onConfirm = {
            actions.submit(action, failure) {
                val review = audience
                audience = null
                when (action) {
                    "delete" -> {
                        session.exchange(path, "DELETE", clientMarketingBody("delete" to true))
                        session.open(newsletterHome)
                    }
                    "send", "schedule" -> {
                        val fresh = session.get(path)
                        require(review != null && fresh.text("status") == "draft" &&
                            fresh.optInt("contentRevision", -1) == campaign.optInt("contentRevision", -2) &&
                            fresh.text("updatedAt") == audienceUpdatedAt)
                        val input = clientMarketingBody("language" to newsletterCopy(session, "native.languageCode"))
                        if (action == "schedule") input.put("at", wireTime(date))
                        session.post("$path/$action", input)
                    }
                    "resume" -> {
                        val authorization = session.get("$path/send-authorization")
                        require(authorization.text("status") == "required" &&
                            !authorization.optBoolean("deliveryInProgress"))
                        val sender = campaign.obj("sender")
                        val input = clientMarketingBody("expectedEpochId" to authorization.opt("epochId"),
                            "contentRevision" to authorization.optInt("contentRevision"),
                            "senderAddress" to sender.text("address"),
                            "senderConnectionId" to sender.text("connectionId"))
                        var result = session.post("$path/resume", input)
                        var remaining = 120
                        while (!result.optBoolean("complete") && remaining-- > 0) {
                            val reviewId = result.text("reviewId")
                            require(reviewId.isNotEmpty())
                            delay(250)
                            result = session.post("$path/resume", input.put("reviewId", reviewId))
                        }
                        require(result.optBoolean("complete"))
                    }
                    else -> {
                        val input = when (action) {
                            "duplicate" -> clientMarketingBody("name" to title.trim())
                            "resend" -> clientMarketingBody("subject" to title.trim(), "unopened" to unopened,
                                "newPeople" to newPeople)
                            else -> JSONObject()
                        }
                        val result = session.post("$path/$action", input)
                        if (action == "duplicate" || action == "resend") {
                            require(result.id.isNotEmpty())
                            session.open("$newsletterHome/campaigns/${segment(result.id)}")
                        }
                    }
                }
                close()
                actions.refresh()
            }
        },
    )
}
