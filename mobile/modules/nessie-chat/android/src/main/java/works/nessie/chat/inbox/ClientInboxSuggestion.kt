package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One CRM suggestion under its message: what Nessie recognised, what it needs, and the actions
 *  a person can take on it. Mirrors ClientsInboxSuggestion in ClientsInboxAnnotations.swift. */
@Composable
internal fun InboxSuggestionRow(
    session: PageSession, base: String, item: JSONObject, contact: JSONObject?, actions: PageActions,
) {
    val label = item.text("displayName")
    val status = item.text("status")
    var confirmation by remember(item.id) { mutableStateOf<JSONObject?>(null) }
    var enteredName by remember(item.id) { mutableStateOf("") }
    var picking by remember(item.id) { mutableStateOf(false) }

    fun act(action: String, continuation: String = "", target: JSONObject? = null) {
        if (actions.busy != null) return
        actions.submit("suggestion-" + item.id, session.inbox("tickets.retry")) {
            val confirm = action == "confirm"
            val body = if (confirm) JSONObject().put("continuation", continuation).put("confirmed", true)
            else JSONObject().put("action", action)
            if (target != null) body.put("target", target)
            if (action == "create" && item.text("kind") == "person") {
                body.put("name", if (item.text("actionReason") == "needs_name")
                    enteredName.trim() else item.text("displayName"))
            }
            val result = session.post("/api/v1/comms/crm-suggestions/${segment(item.id)}" +
                if (confirm) "/confirm" else "/decision", body)
            confirmation = result.takeIf { it.text("state") == "confirmation" }
            actions.refresh()
        }
    }

    NessiePageMargin {
        when (status) {
            "created" -> NessieText(session.inbox("crmSuggestions.added", "name" to label))
            "unknown" -> {
                NessieText(session.inbox("crmSuggestions.notConfirmed", "name" to label))
                val target = when (item.text("kind")) {
                    "business" -> "/comms/businesses"
                    "location" -> "/comms/locations"
                    else -> clientsQuery("/comms/customers", mapOf("view" to "people", "q" to label))
                }
                PageButton(session.inbox(if (target.contains("/customers")) "crmSuggestions.findPerson"
                    else "crmSuggestions.openRecords"), margin = false) { session.open(target) }
            }
            else -> {
                NessieText(label)
                NessieText(suggestionDescription(session, item), role = NessieTextRole.Caption)
                val current = confirmation ?: item.optJSONObject("confirmation")
                if (current != null) {
                    NessieText(current.text("message"))
                    PageButton(session.inbox("crmSuggestions.confirm"), margin = false) {
                        act("confirm", continuation = current.text("continuation"))
                    }
                } else if (item.text("actionReason") == "needs_target") {
                    PageButton(session.inbox("crmSuggestions.someoneElse"), margin = false) { picking = true }
                } else if (item.optBoolean("canAct")) {
                    if (item.text("actionReason") == "needs_name") {
                        val nameLabel = session.inbox("crmSuggestions.nameLabel")
                        NessieFormField(nameLabel) { NessieTextField(enteredName, { enteredName = it }, nameLabel) }
                    }
                    val targetName = item.text("targetDisplayName")
                    PageButton(
                        if (targetName.isEmpty()) session.inbox("crmSuggestions.add")
                        else session.inbox("crmSuggestions.addTo", "name" to targetName),
                        actions.busy == null && (item.text("actionReason") != "needs_name" ||
                            enteredName.isNotBlank()), margin = false) { act("create") }
                } else {
                    val reason = item.text("actionReason")
                    val key = when (reason) {
                        "crm_not_configured" -> "crmNotConfigured"
                        "unsupported" -> "unsupported"
                        "confirmation_pending" -> "confirmationPending"
                        "crm_changed" -> "crmChanged"
                        "identity_lookup_unavailable" -> "lookupUnavailable"
                        "identity_in_progress" -> "inProgress"
                        else -> "noAccess"
                    }
                    NessieText(session.inbox("crmSuggestions.reason.$key"), role = NessieTextRole.Caption)
                    if (reason in setOf("crm_changed", "identity_lookup_unavailable", "identity_in_progress")) {
                        PageButton(session.inbox("crmSuggestions.recheck"), actions.busy == null, margin = false) {
                            actions.submit("recheck", session.inbox("tickets.retry")) {
                                session.post("$base/crm-suggestions/retry",
                                    JSONObject().put("messageId", item.text("messageId")))
                                actions.refresh()
                            }
                        }
                    }
                }
                if (item.optBoolean("canCancel")) {
                    PageButton(session.inbox("crmSuggestions.dismiss", "name" to label), margin = false) {
                        act("cancel")
                    }
                }
            }
        }
    }
    if (picking) {
        InboxSuggestionTargets(session, item, contact, onChoose = { target ->
            picking = false
            act("create", target = target)
        }, onClose = { picking = false })
    }
}

private fun suggestionDescription(session: PageSession, item: JSONObject): String {
    val company = item.text("companyName")
    val reason = item.text("actionReason")
    return when (item.text("kind")) {
        "person" -> when {
            item.text("sourceKind") == "cc" -> session.inbox("crmSuggestions.describe.cc")
            reason in setOf("identity_lookup_unavailable", "identity_in_progress") ->
                session.inbox("crmSuggestions.describe.possiblePerson")
            company.isNotEmpty() -> session.inbox("crmSuggestions.describe.personAt", "company" to company)
            else -> session.inbox("crmSuggestions.describe.person")
        }
        "business" -> session.inbox("crmSuggestions.describe.business")
        "location" -> if (company.isEmpty()) session.inbox("crmSuggestions.describe.location")
            else session.inbox("crmSuggestions.describe.locationFor", "company" to company)
        else -> {
            val kind = when {
                item.obj("values").text("phone").isNotEmpty() -> "Phone"
                item.obj("values").text("email").isNotEmpty() -> "Email"
                else -> "Other"
            }
            val owner = item.text("targetDisplayName")
            val prefix = when {
                owner.isNotEmpty() -> "owner"
                reason == "needs_target" -> "whose"
                else -> "new"
            }
            session.inbox("crmSuggestions.describe.$prefix$kind", "name" to owner)
        }
    }
}
