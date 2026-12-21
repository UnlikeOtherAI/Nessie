package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import works.nessie.ui.*

@Composable
internal fun ContactSuggestion(session: PageSession, actions: PageActions, suggestion: JSONObject) {
    val contact = suggestion.obj("contact")
    val merge = suggestion.text("kind") == "merge"
    val other = suggestion.obj(if (merge) "other" else "record")
    val enabled = suggestion.optBoolean("canAct") && actions.busy == null
    PageNote(session.copy.text("ClientsWork", if (merge) "suggestions.group" else "suggestions.groupLink",
        "a" to contact.clientsLabel(), "b" to other.clientsLabel()))
    suggestion.rows("evidence").forEach { evidence ->
        val kind = evidence.text("kind")
        val label = session.copy.text("ClientsWork", "suggestions.evidence.$kind",
            "agent" to session.copy.text("ClientsWork", "suggestions.anAgent"))
        if (label != "suggestions.evidence.$kind") PageNote(label)
        evidence.text("reason").takeIf { it.isNotEmpty() }?.let { PageNote(it) }
    }
    val restore = suggestion.text("status") == "dismissed" || session.clientsParam("status") == "dismissed"
    if (!restore) PageButton(session.contacts("suggestions.review"), enabled && contact.id.isNotEmpty()) {
        session.open(clientsQuery(contactPath(contact.id),
            if (merge) "review" to suggestion.id else "link" to "1"))
    }
    val answer = if (restore) session.contacts("suggestions.reopen")
        else session.copy.text("ClientsWork", if (merge) "suggestions.notSame" else "suggestions.notThem")
    PageButton(answer,
        enabled && segment(suggestion.id).isNotEmpty()) {
        actions.submit("suggestion", session.copy.text("ClientsWork", "suggestions.answerFailed")) {

            val operation = if (restore) "reopen" else "dismiss"
            session.post("$CLIENTS_API/contact-suggestions/" + segment(suggestion.id) + "/$operation",
                clientsBody(operation to true))
            actions.refresh()
        }
    }
}

@Composable
internal fun ContactPerson(session: PageSession, actions: PageActions, id: String) {
    val read = readPageWithPolicy(session.route.owner to id, actions.version, clearOnAccessLoss = true) {
        val response = session.get(contactApi(id))
        require(response.text("status") == "merged" || response.obj("contact").text("teamId") == session.route.team)
        val linked = response.obj("contact").obj("recordLink").text("status") == "ready"
        val authority = if (linked) session.get("$CLIENTS_API/crm-authorities").rows("authorities")
            .firstOrNull { it.text("teamId") == session.route.team } else null
        response to authority
    }
    ClientsRead(session, read, actions, session.contacts("contacts.unavailable")) { (result, authority) ->
        val contact = result.obj("contact")
        val link = contact.obj("recordLink")
        val destination = when {
            result.text("status") == "merged" && segment(result.text("survivorId")).isNotEmpty() ->
                contactPath(result.text("survivorId"))
            link.text("status") == "ready" -> session.contactRecordPath(link.obj("key"), authority)
            else -> null
        }
        if (destination != null) {
            PageRedirect(session, clientsQuery(destination, "section" to session.clientsParam("section")))
        } else if (contact.id.isNotEmpty()) {
            ContactDetails(session, actions, contact)
        } else PageNote(session.contacts("contacts.unavailable"))
    }
}

@Composable
internal fun ContactDetails(
    session: PageSession, actions: PageActions, contact: JSONObject, linked: Boolean = false, inbox: Boolean = false,
    recovery: AssignmentRecovery = remember(session.route.owner, contact.id) { AssignmentRecovery() },
) {
    val authority = readPage(session.route.owner to "contact-authority", actions.version) {
        session.get("$CLIENTS_API/crm-authorities").rows("authorities").firstOrNull {
            it.text("teamId") == session.route.team
        }
    }
    val suggestions = contact.rows("suggestions")
    val review = session.clientsParam("review")
    var sheet by remember(contact.id, review) {
        mutableStateOf(when {
            review.isNotEmpty() -> "merge"
            session.clientsParam("link") == "1" -> "link"
            session.clientsParam("create") == "person" -> "create"
            else -> ""
        })
    }
    var identity by remember(contact.id) {
        mutableStateOf(contact.rows("identities").firstOrNull { it.id == session.clientsParam("assign") })
    }
    LaunchedEffect(contact.id, authority.value) {
        val provider = authority.value?.text("provider") ?: return@LaunchedEffect
        val pending = contact.rows("identities").firstOrNull { recovery.forAddress(contact.id, it.id, provider) != null }
        if (pending != null && contact.optBoolean("canAct")) {
            identity = pending
            sheet = "assign"
        } else if (identity != null && session.clientsParam("assign") == identity?.id) sheet = "assign"
    }
    var split by remember(contact.id) { mutableStateOf<JSONObject?>(null) }
    val writable = contact.optBoolean("canAct")
    val linkStatus = contact.obj("recordLink").text("status")
    if (!inbox) PageNote(contact.clientsLabel())
    if (linkStatus == "restricted") PageNote(session.contacts("contact.restricted"))
    if (linkStatus == "unavailable") PageNote(session.contacts("contact.unavailable",
        "provider" to contact.obj("recordLink").obj("key").text("provider")))
    if (writable && authority.value != null && !linked && linkStatus !in listOf("restricted", "unavailable")) {
        PageButton(session.contacts("unlinked.link")) { sheet = "link" }
        PageButton(session.contacts("unlinked.create")) { sheet = "create" }
    }
    val identities = contact.rows("identities")
    NessieSection(title = session.contacts("contact.identities")) {
        identities.forEach { item ->
            NessieListRow(title = item.text("senderKey"), subtitle = item.text("senderLabel"))
            if (writable && authority.value != null) PageButton(session.contacts("assignment.assign")) {
                identity = item
                sheet = "assign"
            }
            if (writable && identities.size > 1) PageButton(session.contacts("contact.moveOut")) { split = item }
        }
        if (writable) PageButton(session.contacts("contact.mergeInto")) { sheet = "merge" }
    }
    split?.let { item ->
        NessieConfirm(true, session.contacts("contact.moveTitle"), session.contacts("contact.moveConfirm"),
            session.copy("Cancel"), onConfirm = {
                actions.submit("split", session.contacts("contacts.unavailable")) {
                    session.post(contactApi(contact.id) + "/identities/" + segment(item.id) + "/split",
                        clientsBody("split" to true))
                    actions.refresh()
                }
            }, onDismiss = { split = null })
    }
    suggestions.forEach { ContactSuggestion(session, actions, it) }
    if (!inbox) {
        ContactRecovery(session, actions, contact)
        val history = session.clientsParam("section") == "history"
        ClientsPicker(session.contacts("contact.sections.label"), if (history) "history" else "conversations",
            listOf("conversations", "history").map { it to session.contacts("contact.sections.$it") }) {
            session.clientsUpdate("section" to it, "link" to "", "review" to "", "create" to "")
        }
        if (history) {
            val merges = contact.rows("merges").filter { it.text("survivorId") == contact.id }
            if (merges.isEmpty() && linkStatus != "ready") PageNote(session.contacts("contact.historyEmpty"))
            merges.forEach {
                NessieListRow(title = session.contacts("contact.history.merged", "name" to it.text("mergedLabel")),
                    subtitle = listOf(it.obj("actor").clientsLabel(), session.copy.date(it.text("mergedAt")))
                        .filter(String::isNotBlank).joinToString(" · "))
                if (!it.isNull("unmergedAt")) NessieListRow(session.contacts("contact.history.unmerged",
                    "name" to it.text("mergedLabel")), subtitle = session.copy.date(it.text("unmergedAt")))
            }
            if (linkStatus == "ready") PageNote(session.contacts("contact.history.linked",
                "record" to contact.obj("recordLink").obj("record").clientsLabel()))
        } else ContactConversations(session, actions, contact.id)
    }
    if (writable && sheet.isNotEmpty()) {
        val title = when (sheet) {
            "merge" -> "merge.title"
            "assign" -> "assignment.assign"
            "create" -> "unlinked.create"
            else -> "unlinked.link"
        }
        NessieSheet(isPresented = true, title = session.contacts(title), onClose = { sheet = "" }) {
            when (sheet) {
                "create" -> authority.value?.let {
                    ContactCreateRecord(session, actions, it, contact, "") { sheet = "" }
                }
                else -> ContactMatch(session, actions, contact, identity, sheet, authority.value,
                    suggestions.firstOrNull { it.id == review }, recovery) { sheet = "" }
            }
        }
    }
}

@Composable
private fun ContactConversations(session: PageSession, actions: PageActions, id: String) {
    var cursors by remember(id, actions.version) { mutableStateOf(listOf("")) }
    val cursor = cursors.last()
    val read = readPage(Triple(session.route.owner, id, cursor), actions.version) {
        session.get(clientsQuery("$CLIENTS_API/conversations", "contact" to id, "sort" to "newest",
            "view" to "all", "cursor" to cursor))
    }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { data ->
        val rows = data.rows("conversations").ifEmpty { data.rows("items") }
        if (rows.isEmpty()) NessieEmptyState(session.contacts("contact.noConversations"))
        rows.forEach { row ->
            val name = row.text("customerLabel").ifEmpty { session.contacts("contact.title") }
            val topic = row.text("topic").ifEmpty { row.text("subject") }
            ClientsLink(name, topic.ifEmpty { null }) {
                session.open("/comms/conversations/" + segment(row.id))
            }
        }
        val next = data.text("nextCursor")
        if (cursor.isNotEmpty()) PageButton(session.copy.text("ClientsWork", "common.pagination.previous")) {
            cursors = cursors.dropLast(1)
        }
        if (next.isNotEmpty() && next !in cursors) {
            PageButton(session.copy.text("ClientsWork", "common.pagination.next")) { cursors = cursors + next }
        }
    }
}

@Composable
internal fun ContactRecovery(session: PageSession, actions: PageActions, contact: JSONObject) {
    if (contact.text("teamId") != session.route.team) return
    var undo by remember(contact.id) { mutableStateOf<JSONObject?>(null) }
    var message by remember(contact.id) { mutableStateOf("") }
    val active = contact.rows("merges").filter {
        it.text("survivorId") == contact.id && it.isNull("unmergedAt") && segment(it.id).isNotEmpty()
    }
    val writable = contact.optBoolean("canAct") && actions.busy == null
    fun crmStatus(crm: JSONObject) = when (crm.text("state")) {
        "done" -> session.contacts("merge.crmDone")
        "approval_required" -> session.contacts("merge.crmApproval")
        else -> session.contacts("merge.crmFailed", "error" to crm.text("error").ifEmpty {
            session.contacts("merge.crmNoReason")
        })
    }
    if (message.isNotEmpty()) PageNote(message)
    active.filter { it.obj("crm").text("state") in listOf("failed", "approval_required", "denied") }.forEach { row ->
        NessieListRow(title = row.text("mergedLabel"), subtitle = crmStatus(row.obj("crm")))
        PageButton(session.contacts("merge.retry"), writable) {
            actions.submit("retry-crm", session.contacts("contacts.unavailable")) {
                val result = session.post("$CLIENTS_API/contact-merges/" + segment(row.id) + "/retry-crm",
                    clientsBody("retry" to true))
                message = crmStatus(result.obj("crm"))
                actions.refresh()
            }
        }
    }
    active.firstOrNull()?.let { row ->
        PageNote(session.contacts("merge.undone", "name" to row.text("mergedLabel"),
            "actor" to row.obj("actor").clientsLabel(), "when" to session.copy.date(row.text("mergedAt"))))
        PageButton(session.contacts("merge.unmerge"), writable) { undo = row }
    }
    undo?.let { row ->
        NessieConfirm(true, session.contacts("merge.unmerge"), session.contacts("merge.unmerge"),
            session.copy("Cancel"), onConfirm = {
                actions.submit("unmerge", session.contacts("contacts.unavailable")) {
                    val result = session.post("$CLIENTS_API/contact-merges/" + segment(row.id) + "/unmerge",
                        clientsBody("unmerge" to true))
                    val recovery = result.obj("recordLink")
                    val reason = mapOf("survivor_link_changed" to "merge.unmergeLinkChanged",
                        "hubspot_merged" to "merge.hubSpotUnmerge", "crm_conflicts" to "merge.unmergeConflicts",
                        "crm_failed" to "merge.unmergeCrmFailed")[recovery.text("reason")]
                    message = if (recovery.text("status") == "not_restored" && reason != null) session.contacts(reason)
                        else session.contacts("merge.unmerged", "name" to row.text("mergedLabel"))
                    actions.refresh()
                }
            }, onDismiss = { undo = null })
    }
}



@Composable
private fun ContactLanguagePolicy(
    session: PageSession, actions: PageActions, contact: JSONObject, close: () -> Unit,
) {
    val policy = contact.obj("languagePolicy")
    val existing = policy.optJSONArray("languages")
    var languages by remember { mutableStateOf((0 until (existing?.length() ?: 0))
        .mapNotNull { existing?.optString(it) }) }
    var preferred by remember { mutableStateOf(policy.text("preferredLanguage")) }
    var shared by remember { mutableStateOf(policy.text("handling") == "shared_language_required") }
    fun name(code: String) = Locale.forLanguageTag(code).getDisplayLanguage(session.copy.locale).ifEmpty { code }
    if (languages.size < 16) {
        val choices = Locale.getISOLanguages().filterNot { it in languages }.map { it to name(it) }.sortedBy { it.second }
        ClientsPicker(session.contacts("comms.translation.clientLanguages"), null, choices) { languages = languages + it }
    }
    languages.forEach { code ->
        NessieListRow(title = name(code))
        PageButton(session.contacts("lists.remove"), actions.busy == null) {
            languages = languages - code
            if (preferred == code) preferred = ""
        }
    }
    if (languages.isNotEmpty()) {
        ClientsPicker(session.contacts("comms.translation.replyIn"), preferred,
            listOf("" to session.contacts("comms.translation.replyIn")) + languages.map { it to name(it) }) {
            preferred = it
        }
        NessieSwitchRow(session.contacts("comms.translation.sharedLanguageOnly"), shared, { shared = it })
    }
    PageButton(session.contacts("fields.save"), actions.busy == null) {
        actions.submit("contact-languages", session.contacts("contacts.unavailable")) {
            session.clientsWrite(contactApi(contact.id) + "/language-policy", "PUT",
                clientsBody("languages" to JSONArray(languages), "preferredLanguage" to preferred.ifEmpty { null },
                    "handling" to if (shared) "shared_language_required" else "translation_allowed",
                    "revision" to policy.optInt("revision")))
            close()
            actions.refresh()
        }
    }
}
