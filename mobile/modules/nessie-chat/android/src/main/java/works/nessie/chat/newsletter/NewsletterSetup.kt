package works.nessie.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

internal data class NewsletterFollowUp(val agentId: String, val source: String)

internal fun newsletterFollowUp(overrideId: String, listAgent: String, defaultAgent: String): NewsletterFollowUp =
    when {
        overrideId.isNotBlank() -> NewsletterFollowUp(overrideId, "")
        listAgent.isNotBlank() -> NewsletterFollowUp(listAgent, "fromList")
        defaultAgent.isNotBlank() -> NewsletterFollowUp(defaultAgent, "fromDefault")
        else -> NewsletterFollowUp("", "nobody")
    }

internal fun JSONObject.followUpFor(campaign: JSONObject, overrideId: String): NewsletterFollowUp {
    val follow = obj("followUp")
    return newsletterFollowUp(overrideId, follow.obj("byList").text(campaign.text("listId")), follow.text("defaultAgentId"))
}

internal fun newsletterMissingSteps(listReady: Boolean, senderReady: Boolean, subject: String, hasContent: Boolean) =
    buildList {
        if (!listReady) add("recipients")
        if (!senderReady) add("sender")
        if (subject.isBlank()) add("subject")
        if (!hasContent) add("content")
    }

internal fun newsletterCanTest(missing: List<String>, busy: Boolean, unsaved: Boolean): Boolean =
    !busy && !unsaved && missing.all { it == "recipients" }

/** The campaign's mailbox may be one the reader cannot send from; it is still what is chosen. */
private fun newsletterOffered(chosen: JSONObject, senders: List<JSONObject>): List<JSONObject> {
    val id = chosen.text("connectionId")
    return if (id.isEmpty() || senders.any { it.text("connectionId") == id }) senders else listOf(chosen) + senders
}

@Composable
internal fun NewsletterSetup(
    session: PageSession,
    path: String,
    route: String,
    data: JSONObject,
    options: JSONObject?,
    actions: PageActions,
    confirm: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val draft = data.text("status") == "draft"
    val resend = !data.isNull("resend")
    val sender = data.obj("sender")
    val listId = data.text("listId")
    val list = options?.rows("lists")?.firstOrNull { it.id == listId }
    val listName = list?.clientMarketingLabel() ?: label("resend.theList")
    val hasContent = data.optBoolean("hasContent")
    var notice by remember(path) { mutableStateOf("") }
    fun patch(field: String, value: Any?) {
        actions.newsletter(session, field) {
            session.exchange(path, "PATCH", clientMarketingBody(field to value))
            actions.refresh()
        }
    }

    @Composable fun Field(name: String, title: String, limit: Int, group: String? = null) = key(name) {
        NewsletterSavedField(session, title, data.text(name), limit, actions, group) { patch(name, it) }
    }

    if (draft) Field("name", "new.name", 120)
    if (resend) {
        PageNote(label("setup.isResend"))
        val again = data.obj("resend")
        val who = when {
            again.optBoolean("newPeople") && again.optBoolean("unopened") -> "both"
            again.optBoolean("newPeople") -> "newPeople"
            else -> "unopened"
        }
        PageNote(newsletterCopy(session, "setup.resendTo.$who", "list" to listName))
    }
    if (options != null) {
        if (!resend) {
            if (draft) ClientMarketingChoice(label("setup.recipients"), listId,
                listOf("" to label("setup.chooseList")) + options.rows("lists").clientMarketingOptions()) {
                patch("listId", it.ifEmpty { null })
            } else NessieValueRow(label("setup.recipients"), listName)
            if (draft && list != null) PageNote(newsletterCount(session, "setup.listCount", list.optInt("count")))
        }
        if (draft) ClientMarketingChoice(label("setup.sender"), sender.text("connectionId"),
            listOf("" to label("setup.chooseSender")) + newsletterOffered(sender, options.rows("senders")).map {
                it.text("connectionId") to clientsSenderLabel(it)
            }) { patch("senderConnectionId", it.ifEmpty { null }) }
        if (options.rows("senders").isEmpty()) NewsletterSenderLink(session)
    }
    val unsaved = if (draft) {
        val fromNameEdited = Field("fromName", "setup.senderName", 100, group = "setup.sender")
        val subjectEdited = Field("subject", "setup.subjectLine", 200)
        val previewEdited = Field("previewText", "setup.previewText", 200)
        fromNameEdited || subjectEdited || previewEdited
    } else {
        NessieValueRow(label("setup.sender"), sender.text("address").ifEmpty { label("setup.chooseSender") })
        NessieValueRow(label("setup.sender") + " · " + label("setup.senderName"), data.text("fromName"))
        NessieValueRow(label("setup.subjectLine"), data.text("subject"))
        if (data.text("previewText").isNotBlank()) NessieValueRow(label("setup.previewText"), data.text("previewText"))
        false
    }
    if (options != null) {
        val agents = options.rows("agents").clientMarketingOptions()
        val settings = options.obj("settings")
        val inherited = settings.followUpFor(data, "")
        val fallback = agents.firstOrNull { it.first == inherited.agentId }?.let {
            newsletterCopy(session, "setup.followUp." + inherited.source, "name" to it.second)
        } ?: label("setup.followUp.nobody")
        val title = label("setup.followUp.title")
        val agentId = data.text("agentId")
        if (draft) ClientMarketingChoice(title, agentId, listOf("" to fallback) + agents) {
            patch("agentId", it.ifEmpty { null })
        } else NessieValueRow(title, if (agentId.isEmpty()) fallback else
            agents.firstOrNull { it.first == agentId }?.second ?: label("setup.followUp.nobody"))
        if (settings.text("postalAddress").isBlank()) {
            PageNote(label("setup.noPostalAddress"))
            PageButton(label("setup.noPostalAddressLink")) { session.open("$newsletterHome?tab=settings") }
        }
    }
    val content = data.optJSONObject("content")
    if (hasContent && content != null) {
        val name = remember(content) { data.id + "|" + content.toString().hashCode() }
        Box(
            Modifier.padding(horizontal = NessieSpace.s16)
                .clickable(onClickLabel = label("actions.preview"), role = Role.Button) {
                    session.open("$route/content?preview=1")
                }
                .semantics { contentDescription = label("actions.preview") },
        ) { NewsletterThumbnail(session, name) { NewsletterEmail(content, data.optJSONObject("sendContext")) } }
    }
    if (draft) PageButton(label(if (hasContent) "setup.editEmail" else "setup.writeEmail")) {
        session.open("$route/content")
    }
    val missing = newsletterMissingSteps(list != null || resend,
        sender.text("connectionId").isNotEmpty() && data.text("fromName").isNotBlank(), data.text("subject"), hasContent)
    val canTest = newsletterCanTest(missing, actions.busy != null, unsaved)
    PageButton(label("setup.sendTest"), canTest) {
        actions.newsletter(session, "test", label("setup.testFailed")) {
            val result = session.post("$path/test", clientMarketingBody("language" to label("native.languageCode")))
            notice = newsletterCopy(session, "setup.testSent", "email" to result.text("sentTo"))
        }
    }
    if (notice.isNotEmpty()) PageNote(notice)
    if (draft) {
        if (options != null && missing.isNotEmpty()) PageNote(newsletterCopy(session, "setup.notReady",
            "steps" to missing.joinToString { label("setup.steps.$it") }))
        val ready = options != null && missing.isEmpty() && canTest
        PageButton(label("setup.send"), ready) { confirm("send") }
        PageButton(label("setup.schedule"), ready) { confirm("schedule") }
    } else {
        val count = data.obj("counts").optInt("recipients")
        val category = android.icu.text.PluralRules.forLocale(session.copy.locale).select(count.toDouble())
        val key = if (resend) "setup.scheduledNoticeResend" else "setup.scheduledNotice"
        val plural = "${key}_$category"
        PageNote(newsletterCopy(session, if (label(plural) == plural) key else plural,
            "count" to java.text.NumberFormat.getIntegerInstance(session.copy.locale).format(count),
            "list" to listName, "when" to session.copy.date(data.text("scheduledFor"))))
        PageButton(label("setup.unschedule"), actions.busy == null) { confirm("unschedule") }
    }
}
