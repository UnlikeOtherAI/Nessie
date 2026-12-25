package works.nessie.chat

import android.text.format.DateUtils
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat

/*
 * What the contact surfaces derive from the wire, so a row, a suggestion, the merge
 * review and the picker read the same answer (`contacts/contact-presentation.ts`).
 */

/** The server's own code of a refusal. The sentence a person reads is ours, never the server's. */
internal val Exception.refusalCode: String
    get() = (this as? PageFailure)?.detail?.text("code").orEmpty()

internal val Exception.refusalStatus: Int?
    get() = (this as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull()

internal fun PageSession.contactsAgo(raw: String): String {
    val time = parseTime(raw)?.time ?: return ""
    if (System.currentTimeMillis() - time >= 7 * DateUtils.DAY_IN_MILLIS) return contactsDay(raw)
    return DateUtils.getRelativeTimeSpanString(time).toString()
}

internal fun PageSession.contactsDay(raw: String): String {
    val date = parseTime(raw) ?: return ""
    return DateFormat.getDateInstance(DateFormat.MEDIUM, copy.locale).format(date)
}

/** How an address is written for a person: an Instagram username, a Nessie customer's email, else its key. */
internal fun contactsChannelKey(row: JSONObject): String {
    val handle = row.text("handle")
    return when {
        handle.isNotEmpty() && row.text("provider") == "instagram" -> "@$handle"
        handle.isNotEmpty() && row.text("provider") == "nessie" -> handle
        else -> row.text("senderKey")
    }
}

internal fun PageSession.contactsProvider(provider: String) =
    if (provider.isEmpty()) "" else contacts("providers.$provider")

internal fun contactsCrmName(provider: String) = if (provider == "hubspot") "HubSpot" else "DeepCRM"

internal fun PageSession.contactsOpenCount(count: Int) = when (count) {
    0 -> contacts("merge.noOpenConversations")
    1 -> contacts("merge.openConversations_one", "count" to count)
    else -> contacts("merge.openConversations", "count" to count)
}

/** The first account these contacts came through that the reader does not manage. */
internal fun contactsStandingEndpoint(contacts: List<JSONObject>, managed: Set<String>): String {
    contacts.forEach { contact ->
        contact.rows("channels").ifEmpty { contact.rows("identities") }.forEach { channel ->
            channel.rows("endpoints").firstOrNull { it.id !in managed }?.let { return it.text("label") }
        }
    }
    return ""
}

internal fun PageSession.contactsStanding(contacts: List<JSONObject>, managed: Set<String>): String {
    val account = contactsStandingEndpoint(contacts, managed)
    return if (account.isEmpty()) this.contacts("contact.standingAny")
        else this.contacts("contact.standing", "endpoint" to account)
}

/** The team's accounts this reader manages, which a refused control names. */
@Composable
internal fun contactsManaged(session: PageSession, actions: PageActions): Set<String> =
    readPage(session.route.owner to "managed-endpoints", actions.version) {
        session.get("$CLIENTS_API/endpoints").rows("endpoints").filter { it.optBoolean("canManage") }
            .map { it.id }.toSet()
    }.value.orEmpty()

private val evidenceOrder = listOf(
    "crm_phone", "crm_email", "instagram_handle", "provider_link", "exact_name", "model_judgement", "agent",
)

/** One line per kind of evidence, in the server's ranking order, with the judge's words. */
@Composable
internal fun ContactEvidence(session: PageSession, actions: PageActions, evidence: List<JSONObject>) {
    val byAgent = evidence.any { it.text("kind") == "agent" }
    val agents = readPage(Triple(session.route.owner, "evidence-agents", byAgent), actions.version) {
        // The judge can be a helper the plain list leaves out, so every agent is asked for.
        if (byAgent) session.projRows("/api/v1/agents?scope=all") else emptyList()
    }.value.orEmpty()
    evidenceOrder.mapNotNull { kind -> evidence.firstOrNull { it.text("kind") == kind } }.forEach { row ->
        val name = agents.firstOrNull { it.id == row.text("agentId") }?.clientsLabel().orEmpty()
        val label = session.contacts("suggestions.evidence." + row.text("kind"),
            "agent" to name.ifEmpty { session.contacts("suggestions.anAgent") })
        val reason = row.text("reason")
        val model = row.text("model")
        val detail = listOf(
            if (reason.isEmpty()) "" else session.contacts("suggestions.why", "reason" to reason),
            if (model.isEmpty()) "" else session.contacts("suggestions.judgedBy", "model" to model),
        ).filter(String::isNotEmpty).joinToString(" · ")
        NessieListRow(title = label, subtitle = detail.ifEmpty { null }, subtitleLines = 6)
    }
}

/** One person's side of a comparison: the name and how they reach the team. */
internal fun PageSession.contactsSideDetail(contact: JSONObject): String {
    val newest = contact.rows("channels").firstOrNull() ?: return ""
    val key = contactsChannelKey(newest)
    val account = newest.rows("endpoints").firstOrNull()?.text("label").orEmpty()
    val address = if (account.isEmpty()) key else contacts("suggestions.via", "key" to key, "endpoint" to account)
    return contactsProvider(newest.text("provider")) + " · " + address
}

@Composable
internal fun ContactSide(session: PageSession, contact: JSONObject, onClick: (() -> Unit)? = null) {
    NessieListRow(title = contact.clientsLabel(), subtitle = session.contactsSideDetail(contact).ifEmpty { null },
        onClick = onClick)
}

@Composable
private fun ContactRecordSide(session: PageSession, contact: JSONObject, record: JSONObject) {
    val keys = contact.rows("channels").map { it.text("senderKey") }.toSet()
    val phones = record.cardStrings("phones")
    val emails = record.cardStrings("emails")
    val matched = (phones + emails).firstOrNull { it in keys } ?: emails.firstOrNull() ?: phones.firstOrNull()
    NessieListRow(title = record.clientsLabel(), subtitle = listOfNotNull(
        session.contacts("suggestions.record." + record.obj("key").text("provider")), matched,
    ).joinToString(" · "))
}

/**
 * One claim that two contacts are one person, or that a contact is a CRM record: both
 * sides, the evidence and the answer (`contacts/SuggestionRow.tsx`). [from] is the
 * contact whose page holds it.
 */
@Composable
internal fun ContactSuggestion(session: PageSession, actions: PageActions, suggestion: JSONObject, from: String = "") {
    val contact = suggestion.obj("contact")
    val merge = suggestion.text("kind") == "merge"
    val other = suggestion.obj("other")
    val record = suggestion.obj("record")
    val left = if (merge && from.isNotEmpty() && from == other.id) other else contact
    val right = if (left.id == contact.id) other else contact
    val canAct = suggestion.optBoolean("canAct")
    val enabled = canAct && actions.busy == null
    val provider = record.obj("key").text("provider")
    if (from.isEmpty()) {
        NessieSectionHeader(session.contacts(if (merge) "suggestions.group" else "suggestions.groupLink",
            "a" to left.clientsLabel(), "b" to (if (merge) right else record).clientsLabel()))
        ContactSide(session, left)
        if (merge) ContactSide(session, right) else ContactRecordSide(session, left, record)
    } else if (merge) {
        PageNote(session.contacts("suggestions.samePerson", "name" to right.clientsLabel()))
        ContactSide(session, right)
    } else {
        PageNote(session.contacts("suggestions.sameRecord",
            "name" to record.clientsLabel(), "provider" to contactsCrmName(provider)))
        ContactRecordSide(session, left, record)
    }
    ContactEvidence(session, actions, suggestion.rows("evidence"))
    if (!canAct) {
        val managed = contactsManaged(session, actions)
        PageNote(session.contactsStanding(if (merge) listOf(left, right) else listOf(left), managed))
    }
    val dismissed = suggestion.text("status") == "dismissed" || session.clientsParam("status") == "dismissed"
    if (!dismissed) {
        val label = when {
            !merge -> "suggestions.link"
            from.isEmpty() -> "suggestions.merge"
            else -> "suggestions.review"
        }
        PageButton(session.contacts(label), enabled && contact.id.isNotEmpty()) {
            session.open(clientsQuery(contactPath(contact.id),
                if (merge) "review" to suggestion.id else "link" to "1"))
        }
    }
    val operation = if (dismissed) "reopen" else "dismiss"
    PageButton(session.contacts(when {
        dismissed -> "suggestions.reopen"
        merge -> "suggestions.notSame"
        else -> "suggestions.notThem"
    }), enabled && segment(suggestion.id).isNotEmpty()) {
        actions.submit("suggestion", session.contacts("suggestions.answerFailed")) {
            session.post("$CLIENTS_API/contact-suggestions/" + segment(suggestion.id) + "/$operation",
                clientsBody(operation to true))
            actions.refresh()
        }
    }
}

private fun PageSession.identityLink(assignment: JSONObject?): String = when {
    assignment == null -> contacts("assignment.unassigned")
    assignment.text("status") == "restricted" -> contacts("assignment.restricted")
    assignment.text("status") == "unavailable" || assignment.text("label").isEmpty() ->
        contacts("assignment.unavailable")
    else -> contacts("assignment.linkedTo", "name" to assignment.text("label"))
}

private fun identityRecordPath(assignment: JSONObject?, team: String): String? {
    if (assignment == null || assignment.text("status") != "ready") return null
    val provider = segment(assignment.text("provider"))
    val record = segment(assignment.text("recordId"))
    val owner = segment(team)
    return when (assignment.text("kind")) {
        "person" -> "/comms/customers/$provider/$owner/$record"
        "business" -> "/comms/businesses/$provider/$owner/$record"
        else -> "/comms/records/$provider/$owner/" + segment(assignment.text("objectId")) + "/$record"
    }
}

/** One way a person reached us (`contacts/IdentityRow.tsx`). */
@Composable
internal fun ContactIdentityRow(session: PageSession, identity: JSONObject, showLink: Boolean = true) {
    val key = contactsChannelKey(identity)
    val sender = identity.text("senderLabel")
    val assignment = identity.optJSONObject("assignment")
    val endpoints = identity.rows("endpoints").map { it.text("label") }.filter(String::isNotEmpty).joinToString(", ")
    val seen = session.contacts("contact.seen", "first" to session.contactsDay(identity.text("firstSeenAt")),
        "last" to session.contactsAgo(identity.text("lastSeenAt")))
    val detail = listOf(
        if (sender.isEmpty() || sender == key) "" else key,
        session.contactsProvider(identity.text("provider")),
        if (showLink) session.identityLink(assignment) else "",
        if (endpoints.isEmpty()) "" else session.contacts("contact.via", "endpoints" to endpoints),
        seen,
    ).filter(String::isNotEmpty).joinToString("\n")
    val path = identityRecordPath(assignment, session.route.team).takeIf { showLink }
    NessieListRow(title = if (sender.isEmpty()) key else sender, subtitle = detail, subtitleLines = 6,
        leading = NessieRowLeading.Mark(commsProviderMark(identity.text("provider"))),
        accessory = path?.let { NessieRowAccessory.Chevron }, onClick = path?.let { { session.open(it) } })
}
