package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val consentChoices = mapOf("confirm" to "confirmed", "decline" to "declined", "reset" to "not_confirmed")

private class StandingChange(val action: String, val title: String, val message: String, val suppression: String? = null)

/** When and how the consent got where it is. */
private fun consentLine(session: PageSession, consent: JSONObject): String {
    val state = consent.text("state")
    val day = session.contactsDay(consent.text("at"))
    if (day.isEmpty()) return session.contacts("newsletter.record.consent.lines.${state}Undated")
    val source = consent.text("source")
    val via = if (source.isEmpty()) "" else session.contacts("newsletter.record.consent.via.$source")
    return session.contacts("newsletter.record.consent.lines.$state", "via" to via, "when" to day)
        .replace(" .", ".").replace(" ;", ";")
}

@Composable
internal fun RecordMarketing(session: PageSession, parent: PageActions, id: String) {
    val path = "$CLIENTS_API/newsletter/records/" + segment(id)
    val actions = rememberActions()
    val version = parent.version to actions.version
    val standing = readPageWithPolicy(session.route.owner to (path to version), 0, true) { session.get(path) }
    val batches = readPageWithPolicy(session.route.owner to (path to version), 0, true) {
        session.get(clientsQuery("$CLIENTS_API/outreach/batches", "recordId" to id)).rows("rows")
    }
    fun label(key: String) = session.contacts("newsletter.record.$key")
    val data = standing.value
    val consent = data?.optJSONObject("consent")
    val skipped = data?.rows("skipped").orEmpty()
    val recent = data?.rows("recent").orEmpty()
    val history = batches.value.orEmpty().take(5)
    if (standing.failed || batches.failed) {
        NessieErrorState(session.contacts("contacts.loadFailed"), onRetry = actions::refresh, layout = NessieStateLayout.Inline)
    }
    if (consent == null && skipped.isEmpty() && recent.isEmpty() && history.isEmpty()) return
    val ready = !standing.loading && !standing.failed && actions.busy == null
    var change by remember(data) { mutableStateOf<StandingChange?>(null) }
    NessieSection(title = label("title")) {
        if (consent != null && consent.text("state") in consentChoices.values) {
            val state = consent.text("state")
            NessieListRow(label("consent.states.$state"), subtitle = consentLine(session, consent), subtitleLines = 4)
            for ((action, value) in consentChoices) {
                if (state == value) continue
                val title = label("consent.actions.$action")
                NessieButton(title, enabled = ready, onClick = {
                    val message = when (action) {
                        "confirm" -> label("consent.confirmDialog.lead")
                        "decline" -> label("consent.declineDialog.body")
                        else -> session.copy("marketing.reset")
                    }
                    change = StandingChange(action, title, message)
                })
            }
        }
        for (row in skipped) {
            val kind = row.text("kind")
            val list = row.optJSONObject("list")
            val key = when { kind == "bounced" -> "bounced"; list == null -> "all"; else -> "list" }
            NessieText(session.contacts("newsletter.record.skipped.$key", "email" to row.text("email"),
                "when" to session.copy.date(row.text("at")), "list" to list?.text("name").orEmpty()))
            val reason = row.text("reason")
            if (reason.isNotEmpty()) PageNote(session.contacts("newsletter.record.reason",
                "reason" to label("reasons.$reason")))
            if (kind in setOf("bounced", "unsubscribed") && row.id.isNotBlank()) {
                val title = label("undo.$kind")
                NessieButton(title, onClick = {
                    change = StandingChange("undo", title, label("confirm." + kind + "Body"), row.id)
                }, enabled = ready)
            }
        }
        if (recent.isNotEmpty()) PageNote(label("recent"))
        for (row in recent) {
            val campaign = row.text("campaignId")
            val did = listOf(label("outcomes." + row.text("outcome")), session.contactsDay(row.text("sentAt")))
                .filter(String::isNotEmpty).joinToString(" · ")
            if (campaign.isNotBlank()) ClientsLink(row.clientsLabel(), did) {
                session.open("/comms/newsletter/campaigns/" + segment(campaign))
            }
        }
        if (history.isNotEmpty()) PageNote(label("batches"))
        for (batch in history) {
            val detail = listOf(label("channels." + batch.text("channel")),
                label("batchStatus." + batch.text("status")), session.contactsDay(batch.text("sentAt"))).filter(String::isNotEmpty).joinToString(" · ")
            if (batch.id.isNotBlank()) ClientsLink(batch.clientsLabel(), detail) {
                session.open("/comms/outreach/batches/" + segment(batch.id))
            }
        }
    }
    change?.let { operation ->
        val needsReason = operation.action == "confirm"
        var reason by remember(operation) { mutableStateOf("") }
        val busy = actions.busy != null
        NessieSheet(title = operation.title, isPresented = true, onClose = { change = null },
            confirm = NessieSheetAction(operation.title, ready && (!needsReason || reason.isNotBlank()), busy) {
                val source = reason.trim()
                actions.submit(operation.action, session.contacts("contacts.loadFailed")) {
                    if (operation.suppression != null) {
                        session.clientsWrite("$CLIENTS_API/newsletter/suppressions/" + segment(operation.suppression),
                            "DELETE", clientsBody("delete" to true))
                    } else {
                        val update = JSONObject().put("state", consentChoices.getValue(operation.action))
                        if (needsReason) update.put("reason", source)
                        session.clientsWrite("$path/consent", "PUT", update)
                    }
                    change = null
                    actions.refresh()
                }
            }) {
            NessieText(operation.message)
            if (needsReason) {
                val title = label("consent.confirmDialog.reason")
                NessieFormField(title, isRequired = true) {
                    NessieTextField(reason, { reason = it }, title, enabled = !busy, maxLength = 500)
                }
            }
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        }
    }
}
