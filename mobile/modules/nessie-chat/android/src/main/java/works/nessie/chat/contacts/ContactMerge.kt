package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Merge contacts (`contacts/MergeReviewDialog.tsx`): which of the two to keep, what each
 * one holds and, when both are linked to different records, which record stays.
 */
@Composable
internal fun ContactMergeReview(
    session: PageSession,
    actions: PageActions,
    contactId: String,
    otherId: String,
    suggestion: JSONObject?,
    close: () -> Unit,
) {
    val read = readPage(Triple(session.route.owner, contactId, otherId), actions.version) {
        listOf(contactId, otherId).map { id ->
            val detail = session.get(contactApi(id))
            if (detail.text("status") == "merged") null
            else detail.obj("contact").also { require(it.text("teamId") == session.route.team) }
        }
    }
    ClientsRead(session, read, actions, session.contacts("merge.loadFailed")) { sides ->
        val first = sides[0]
        val second = sides[1]
        if (first == null || second == null || first.id == second.id) {
            PageNote(session.contacts("merge.alreadyMerged"))
        } else ContactMergeChoice(session, actions, first, second, suggestion, close)
    }
}

/** The one linked to a CRM record; when both or neither are, the older (merge.md §2). */
private fun defaultSurvivor(first: JSONObject, second: JSONObject): String {
    val firstLinked = first.optJSONObject("recordLink") != null
    val secondLinked = second.optJSONObject("recordLink") != null
    if (firstLinked != secondLinked) return if (firstLinked) first.id else second.id
    fun since(contact: JSONObject) = contact.rows("identities").map { it.text("firstSeenAt") }
        .filter(String::isNotEmpty).minOrNull() ?: contact.text("lastSeenAt")
    return if (since(second) < since(first)) second.id else first.id
}

private fun PageSession.mergeRecordLine(contact: JSONObject): String {
    val link = contact.optJSONObject("recordLink") ?: return contacts("merge.notLinked")
    val provider = link.obj("key").text("provider")
    return when (link.text("status")) {
        "ready" -> link.obj("record").clientsLabel() + " · " + contacts("suggestions.record.$provider")
        "restricted" -> contacts("contact.restricted")
        else -> contacts("contact.unavailable", "provider" to contactsCrmName(provider))
    }
}

@Composable
private fun ContactMergeSide(session: PageSession, contact: JSONObject, keep: Boolean, onKeep: () -> Unit) {
    NessieListRow(title = contact.clientsLabel(), subtitle = listOf(
        session.contactsOpenCount(contact.optInt("openConversations")),
        session.mergeRecordLine(contact),
    ).joinToString("\n"), meta = if (keep) session.contacts("merge.keepContact") else null,
        isSelected = keep, subtitleLines = 4, onClick = onKeep)
    contact.rows("identities").forEach { identity ->
        val sender = identity.text("senderLabel")
        val address = session.contactsProvider(identity.text("provider")) + " · " + contactsChannelKey(identity)
        NessieListRow(title = sender.ifEmpty { address }, subtitle = address.takeIf { sender.isNotEmpty() },
            leading = NessieRowLeading.Mark(commsProviderMark(identity.text("provider"))))
    }
}

@Composable
private fun ContactMergeChoice(
    session: PageSession,
    actions: PageActions,
    first: JSONObject,
    second: JSONObject,
    suggestion: JSONObject?,
    close: () -> Unit,
) {
    val left = first.obj("recordLink").obj("key")
    val right = second.obj("recordLink").obj("key")
    val conflict = left.text("recordId").isNotEmpty() && right.text("recordId").isNotEmpty() &&
        left.text("provider") == right.text("provider") && left.text("teamId") == right.text("teamId") &&
        left.text("recordId") != right.text("recordId")
    var keep by remember(first.id, second.id) { mutableStateOf(defaultSurvivor(first, second)) }
    var record by remember(first.id, second.id) { mutableStateOf("survivor") }
    val deep = left.text("provider") == "deepcrm"
    var mergeRecords by remember(first.id, second.id) { mutableStateOf(deep) }
    var confirm by remember { mutableStateOf(false) }
    val survivor = if (keep == second.id) second else first
    val merged = if (keep == second.id) first else second
    val label = session.contacts("merge.submit")
    PageNote(session.contacts("merge.description"))
    suggestion?.let { ContactEvidence(session, actions, it.rows("evidence")) }
    listOf(first, second).forEach { contact ->
        ContactMergeSide(session, contact, contact.id == survivor.id) { if (actions.busy == null) keep = contact.id }
    }
    if (conflict) {
        NessieSectionHeader(session.contacts("merge.crmRecords"))
        listOf(first, second).forEach { contact ->
            val which = if (contact.id == survivor.id) "survivor" else "merged"
            val link = contact.obj("recordLink")
            val row = link.obj("record")
            val ready = link.text("status") == "ready"
            val reach = row.cardStrings("emails").firstOrNull() ?: row.cardStrings("phones").firstOrNull().orEmpty()
            NessieListRow(
                title = if (ready) row.clientsLabel() else session.contacts("contact.restricted"),
                subtitle = listOf(row.text("companyLabel"), row.text("lifecycle"), reach)
                    .filter(String::isNotEmpty).joinToString(" · ").takeIf { ready && it.isNotEmpty() },
                meta = if (record == which) session.contacts("merge.keepRecord") else null,
                isSelected = record == which, onClick = { if (actions.busy == null) record = which })
        }
        NessieSwitchRow(session.contacts(if (deep) "merge.deepCrm" else "merge.hubSpot"),
            mergeRecords, { mergeRecords = it })
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val canAct = first.optBoolean("canAct") && second.optBoolean("canAct")
    if (!canAct) {
        val managed = contactsManaged(session, actions)
        PageNote(session.contactsStanding(listOf(first, second), managed))
    }
    PageButton(label, canAct && actions.busy == null) { confirm = true }
    val changed = session.contacts("merge.changed")
    val already = session.contacts("merge.alreadyMerged")
    val forbidden = session.contacts("merge.forbidden")
    val failed = session.contacts("merge.failed")
    NessieConfirm(confirm, label, label, session.copy("Cancel"), onConfirm = {
        actions.submitRecovering("merge", { error ->
            if (error.refusalCode in listOf("CONTACT_CHANGED", "CONTACT_MERGED")) actions.refresh()
            when (error.refusalCode) {
                "CONTACT_CHANGED" -> changed
                "CONTACT_MERGED" -> already
                "CONTACT_FORBIDDEN" -> forbidden
                else -> failed
            }
        }) {
            val body = clientsBody("mergedContactId" to merged.id, "survivorRevision" to survivor.optInt("revision"),
                "mergedRevision" to merged.optInt("revision"))
            suggestion?.let { body.put("suggestionId", it.id) }
            if (conflict) body.put("crm", clientsBody("keepRecordOf" to record, "mergeRecords" to mergeRecords))
            val id = try {
                session.post(contactApi(survivor.id) + "/merge", body).text("survivorId").ifEmpty { survivor.id }
            } catch (failure: PageFailure) {
                // The local merge can commit before DeepCRM answers, or someone else did exactly this.
                // Read the merged contact rather than sending another merge.
                val gone = runCatching { session.get(contactApi(merged.id)) }.getOrNull()
                if (gone?.text("status") != "merged" || gone.text("survivorId") != survivor.id) throw failure
                survivor.id
            }
            close()
            if (id != first.id) session.open(contactPath(id))
            else {
                session.clientsUpdate("review" to "", "link" to "")
                actions.refresh()
            }
        }
    }, onDismiss = { confirm = false })
}
