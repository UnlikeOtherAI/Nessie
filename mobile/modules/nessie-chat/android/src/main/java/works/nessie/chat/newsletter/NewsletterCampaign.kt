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
        if (tab == "recipients") NewsletterPeople(session, path, false, actions)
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
            }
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
}

@Composable
private fun NewsletterCampaignAction(
    session: PageSession,
    path: String,
    campaign: JSONObject,
    detail: JSONObject?,
    listName: String,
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
                "list" to listName))
        }
    }
    if (action == "schedule") NessiePageMargin {
        LocalDateTimeRow(session.copy, newsletterCopy(session, "schedule.when"), date, { date = it },
            mode = NessieDateMode.DateTime, min = Date())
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
                "list" to listName), selected, change)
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
