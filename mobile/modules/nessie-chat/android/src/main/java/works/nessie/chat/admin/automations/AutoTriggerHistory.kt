package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

// What each delivery of a trigger did, in words (`TriggerHistory.tsx`, `deliverySummary`).

private val REENTRY = setOf("agent_origin", "token_origin", "source_origin", "system_origin", "not_board_editor")

private fun AutoLines.deliveryStatus(status: String) =
    word(Auto.adminKey("statusSentences.delivery." + status + ".label"), status)

private fun AutoLines.deliverySource(source: String): String {
    val name = if (source.isEmpty() || source == "explicit_human_start") "manual" else source
    return word(Auto.adminKey("statusSentences.deliverySource." + name), name.replace('_', ' '))
}

private fun AutoLines.deliveryRun(status: String) =
    word(Auto.adminKey("statusSentences.run." + status + ".label"), status)

private fun AutoLines.intakeOutcome(outcome: String) =
    word(Auto.adminKey("triggers.intake." + outcome), adminText("triggers.intake.unavailable"))

private fun deliveryFeedback(payload: AutoValue): String? {
    if (payload["kind"].text == "repositoryFeedback") return Auto.filled(payload["status"].text)
    return payload["feedbackStatus"].text.takeIf { it in listOf("observed", "partial", "unmatched") }
}

private fun AutoLines.deliveryLine(payload: AutoValue): String? {
    if (payload["kind"].text == "standing_policy_refused") {
        val reason = payload["reason"].text
        return word(Auto.adminKey("triggers.ticket.delivery.machineRefusal." + reason), reason)
    }
    return when {
        payload["outcome"].text.isEmpty() -> null
        payload["event"].text.isNotEmpty() -> eventDelivery(payload)
        payload["toVersionId"].text.isNotEmpty() -> documentDelivery(payload)
        payload["taskId"].text.isNotEmpty() -> ticketDelivery(payload)
        else -> null
    }
}

private fun AutoLines.ticketDelivery(payload: AutoValue): String {
    val reason = payload["skipReason"].text
    if (payload["outcome"].text == "skipped" && reason.isNotEmpty()) {
        val work = payload["session"]["status"].text
        if (work.isNotEmpty() && reason == "no_longer_applies") {
            return word(Auto.adminKey("triggers.ticket.delivery.sessionSkip." + work), work)
        }
        if (payload["reentry"].yes && reason in REENTRY) {
            return word(Auto.adminKey("triggers.ticket.delivery.reentry." + reason), reason)
        }
        return word(Auto.adminKey("triggers.ticket.delivery.skipped." + reason), reason)
    }
    return when (payload["outcome"].text) {
        "pickup" -> adminText("triggers.ticket.delivery.pickup")
        "reentry" -> adminText("triggers.ticket.delivery.reentryWake")
        "end" -> adminText("triggers.ticket.delivery.end")
        else -> {
            val wake = payload["wakeReason"].text
            val why = if (wake.isEmpty()) adminText("triggers.ticket.delivery.aChange")
                else word(Auto.adminKey("triggers.ticket.delivery.wakeReasons." + wake), wake)
            adminText("triggers.ticket.delivery.follow", "reason" to why,
                "untrusted" to if (payload["untrusted"].yes) adminText("triggers.ticket.delivery.untrusted") else "")
        }
    }
}

private fun AutoLines.documentDelivery(payload: AutoValue): String {
    val reason = payload["skipReason"].text
    if (payload["outcome"].text == "skipped" && reason.isNotEmpty()) {
        return word(Auto.adminKey("triggers.document.delivery.skipped." + reason), reason)
    }
    val from = payload["fromVersionNumber"].count
    val to = payload["toVersionNumber"].count
    val versions = if (from > 0) adminText("triggers.document.delivery.versionRange", "from" to from, "to" to to)
        else adminText("triggers.document.delivery.version", "version" to to)
    val merged = payload["versionsCoalesced"].count
    val saves = if (merged > 1) adminText("triggers.document.delivery.coalesced", "count" to merged) else ""
    return if (payload["outcome"].text == "ticket_work") {
        adminText("triggers.document.delivery.ticketWork", "versions" to versions, "saves" to saves)
    } else {
        adminText("triggers.document.delivery.agentReview", "versions" to versions, "saves" to saves)
    }
}

private fun AutoLines.eventDelivery(payload: AutoValue): String {
    val outcome = payload["outcome"].text
    if (outcome != "skipped") return word(Auto.adminKey("triggers.delivery." + outcome), outcome)
    val reason = payload["skipReason"].text
    val event = AutoTriggerEvent.named(payload["event"].text)
    // The dispatcher's own cap, the same for every event.
    if (reason == "wake_limit") {
        return adminText("triggers.delivery.wakeLimit",
            "subject" to (event?.subject(session) ?: adminText("triggers.delivery.subject")))
    }
    return event?.skip(session, reason) ?: when (reason) {
        "agent_channel_access_lost" -> adminText("triggers.health.agentChannelAccessLost")
        "internal_event_authority_lost" -> adminText("triggers.health.internalEventAuthorityLost")
        "internal_event_config_invalid" -> adminText("triggers.health.internalEventConfigInvalid")
        "internal_event_scope_gone" -> adminText("triggers.health.internalEventScopeGone")
        else -> reason
    }
}

// MARK: Rows

internal fun AutoLines.deliveries(rows: List<AutoValue>, trigger: String, original: (String) -> Unit) {
    for (delivery in rows) {
        val id = "delivery-" + delivery.id
        val meta = stamp(delivery["createdAt"].text)
        val payload = delivery["payload"]
        if (delivery["source"].text != "untrusted") {
            delivered(id, delivery, meta)
            continue
        }
        val record = payload["recordId"].text
        val kept = if (record.isEmpty()) null else adminText("triggers.intake.record", "id" to record)
        row(id, Auto.joined(intakeOutcome(payload["outcome"].text), payload["category"].text),
            Auto.joined(delivery.id, kept, separator = "\n"), meta)
        if (delivery["triggerId"].text == trigger) {
            button("$id-original", adminText("triggers.intake.original")) { original(delivery.id) }
        }
    }
}

private fun AutoLines.delivered(id: String, delivery: AutoValue, meta: String) {
    val payload = delivery["payload"]
    val told = deliveryLine(payload)
    val seen = deliveryFeedback(payload)
    val ran = delivery["runStatus"].text
    val status = delivery["status"].text
    val number = payload["number"].count
    val label = Auto.joined(
        if (seen == "partial" || seen == "unverified") null else deliveryStatus(status),
        if (ran.isEmpty() || ran == "completed") null else deliveryRun(ran),
        if (delivery["source"].text == "repository-feedback") adminText("triggers.repository.name")
            else deliverySource(delivery["source"].text))
    val reviewed = seen?.let {
        val said = word(Auto.adminKey("triggers.repository.feedback." + it), it)
        if (number > 0) "#$number · $said" else said
    }
    val wrong = if (told != null && status == "skipped") null else delivery["errorMessage"].text
    row(id, label, Auto.joined(reviewed, told, wrong, separator = "\n"), meta)
}

/** What somebody outside sent, kept for a while so a person can check it (`Original`). */
@Composable
internal fun AutoOriginal(session: AdminSession, trigger: String, delivery: String, close: () -> Unit) {
    val query = remember(delivery) { AutoQuery() }
    AutoLoad(delivery) {
        query.load(session, "/api/v1/workflows/triggers/" + segment(trigger) + "/history/" + segment(delivery) +
            "/evidence")
    }
    val said = query.data?.get("body")
    SecretOnScreen(said?.isText == true)
    AutoItems(session.autoLines {
        when {
            query.pending -> loading("loading")
            said != null && said.isText -> notice("body", said.text)
            else -> notice("expired", adminText("triggers.intake.expired"))
        }
        button("close", adminText("common.close"), run = close)
    })
}
