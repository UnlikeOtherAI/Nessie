package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.newsletterNumber(value: Int): String =
    java.text.NumberFormat.getIntegerInstance(copy.locale).format(value)

/** "Sent 1 Oct 2026, 09:30", "Goes out …": the campaign's state with its moment, as the web says it. */
internal fun newsletterStatusSentence(session: PageSession, campaign: JSONObject): String {
    fun on(key: String, field: String) = newsletterCopy(session, "status.$key",
        "when" to session.copy.date(campaign.text(field).ifEmpty { campaign.text("updatedAt") }))
    return when (campaign.text("status")) {
        "draft" -> on("editedOn", "updatedAt")
        "scheduled" -> on("scheduledFor", "scheduledFor")
        "sent" -> on("sentOn", "sentAt")
        "sending" -> {
            val paused = campaign.optJSONObject("paused")
            val counts = campaign.optJSONObject("counts")
            if (paused != null) {
                val until = parseTime(paused.text("until"))?.let {
                    java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, session.copy.locale).format(it)
                }.orEmpty()
                newsletterCopy(session, "status.pausedUntil", "when" to until)
            } else if (counts == null) newsletterCopy(session, "status.sending")
            else newsletterCopy(session, "status.sentSoFar",
                "sent" to session.newsletterNumber(counts.optInt("sent")),
                "total" to session.newsletterNumber(counts.optInt("recipients")))
        }
        else -> ""
    }
}

/** A campaign as its row on the web's list reads: what it is, where it stands, who it goes to and how it did. */
@Composable
internal fun NewsletterCampaignRow(session: PageSession, campaign: JSONObject, lists: List<JSONObject>?) {
    val list = lists?.firstOrNull { it.id == campaign.text("listId") }
    val counts = campaign.optJSONObject("counts")
    val people = counts?.optInt("recipients") ?: list?.optInt("count")
    val listName = list?.clientMarketingLabel()
        ?: newsletterCopy(session, "table.noList").takeIf { lists != null || campaign.text("listId").isEmpty() }
    val lines = mutableListOf(
        campaign.text("subject").ifEmpty { newsletterCopy(session, "table.noSubject") },
        newsletterStatusSentence(session, campaign),
        listOfNotNull(listName, people?.let { newsletterCount(session, "table.people", it) }).joinToString(" · "),
    )
    if (campaign.text("status") == "sent" && counts != null) {
        val percent = session.newsletterPercent().apply { minimumFractionDigits = 0 }
        val metrics = NewsletterMetrics(counts)
        lines += newsletterCopy(session, "table.ratesLine", "opened" to percent.format(metrics.rate("opened")),
            "clicked" to percent.format(metrics.rate("clicked")))
        lines += newsletterCopy(session, "table.left") + ": " + session.newsletterNumber(metrics.left)
    }
    NessieListRow(campaign.clientMarketingLabel(), subtitle = lines.filter(String::isNotEmpty).joinToString("\n"),
        subtitleLines = 6, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("$newsletterHome/campaigns/${segment(campaign.id)}") })
}

/** A signup form: its title, where people land, how many are in or waiting, and whether it takes signups. */
@Composable
internal fun NewsletterSignupFormRow(session: PageSession, form: JSONObject, lists: List<JSONObject>?) {
    val listName = lists?.firstOrNull { it.id == form.text("listId") }?.clientMarketingLabel()
        ?: newsletterCopy(session, "forms.table.noList").takeIf { lists != null || form.text("listId").isEmpty() }
    val counts = form.obj("counts")
    fun counted(key: String, field: String) = counts.optInt(field).takeIf { it > 0 }
        ?.let { newsletterCount(session, key, it) }
    val status = if (form.isNull("blocked")) newsletterCopy(session, "forms.status.open")
    else newsletterCopy(session, "forms.status.blocked") + " · " +
        newsletterCopy(session, "forms.blocked." + form.text("blocked"))
    val lines = listOfNotNull(
        form.text("title"), listName,
        newsletterCount(session, "forms.table.inList", counts.optInt("added")),
        counted("forms.table.toAdd", "confirmed"), counted("forms.table.pending", "pending"),
        counted("forms.table.blocked", "blocked"), status,
        newsletterCopy(session, "forms.table.created") + ": " + session.copy.date(form.text("createdAt")),
    )
    NessieListRow(form.clientMarketingLabel(), subtitle = lines.filter(String::isNotEmpty).joinToString("\n"),
        subtitleLines = 8, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("$newsletterHome/forms/${segment(form.id)}") })
}

/** A filter's name with how many of the whole form or send are behind it. */
internal fun newsletterFilterTitle(
    session: PageSession, prefix: String, value: String, counts: JSONObject?, signup: Boolean,
): String {
    val title = newsletterCopy(session, "${prefix}filters.$value")
    if (counts == null || signup && value == "all") return title
    val number = if (signup) counts.optInt(value) else {
        val totals = NewsletterMetrics(counts)
        when (value) {
            "all" -> counts.optInt("recipients")
            "unopened" -> maxOf(0, totals.delivered - counts.optInt("opened"))
            "unsubscribed" -> totals.left
            else -> counts.optInt(value)
        }
    }
    return "$title (${session.newsletterNumber(number)})"
}

/** How many are shown, out of how many when the list holds more. */
internal fun newsletterShowing(session: PageSession, prefix: String, shown: Int, total: Int?): String =
    if (total != null && shown < total) newsletterCopy(session, "${prefix}showing",
        "shown" to session.newsletterNumber(shown), "total" to session.newsletterNumber(total))
    else newsletterCount(session, "${prefix}count", total ?: shown)

/** Where a signup stands, and since when. */
internal fun newsletterSignupDetail(session: PageSession, row: JSONObject): String {
    fun since(key: String, field: String) = newsletterCopy(session, "forms.signups.detail.$key",
        "when" to session.copy.date(row.text(field).ifEmpty { row.text("createdAt") }))
    return when (row.text("state")) {
        "pending" -> if (row.text("confirmationSentAt").isEmpty()) {
            newsletterCopy(session, "forms.signups.detail.pendingUnsent")
        } else since("pending", "confirmationSentAt")
        "confirmed" -> since("confirmed", "confirmedAt")
        "added" -> since("added", "addedAt")
        "blocked" -> newsletterCopy(session, "forms.signups.blocked." + row.text("blockedCode").ifEmpty { "invalid" })
        "expired" -> newsletterCopy(session, "forms.signups.detail.expired")
        else -> ""
    }
}

/** The page or the link a signup came in through. */
internal fun newsletterSignupSource(session: PageSession, row: JSONObject): String {
    if (row.text("source") == "hosted") return newsletterCopy(session, "forms.signups.source.hosted")
    val origin = row.text("pageOrigin")
    return if (origin.isEmpty()) newsletterCopy(session, "forms.signups.source.embed")
    else newsletterCopy(session, "forms.signups.source.embedAt", "origin" to origin)
}
