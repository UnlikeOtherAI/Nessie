package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** A contact-form count in the reader's plural. */
internal fun formsCount(session: PageSession, key: String, count: Int): String {
    val category = android.icu.text.PluralRules.forLocale(session.copy.locale).select(count.toDouble())
    val plural = "${key}_$category"
    val written = java.text.NumberFormat.getIntegerInstance(session.copy.locale).format(count)
    val chosen = if (formsCopy(session, plural) == plural) key else plural
    return session.copy.text("ClientsForms", chosen, "count" to written)
}

/** Every contact form: what it is called, whether it takes messages, what has come in and where it is live. */
@Composable
internal fun ContactFormList(session: PageSession, rows: List<JSONObject>, actions: PageActions) {
    val lists = readPage("contact-form-lists", actions.version) {
        session.get("$clientMarketingApi/contact-lists").rows("lists")
    }
    NessieSection {
        for (row in rows) key(row.id) {
            val counts = row.obj("counts")
            val unread = counts.optInt("unread")
            val listId = row.text("listId")
            val listName = lists.value?.firstOrNull { it.id == listId }?.clientMarketingLabel()
            val origin = row.optJSONObject("installation")?.optJSONArray("origins")?.optString(0).orEmpty()
            val standing = listOfNotNull(
                formsCopy(session, if (row.text("blocked").isEmpty()) "status.open" else "status.blocked"),
                formsCount(session, "table.messages", counts.optInt("total")),
                if (unread > 0) formsCount(session, "table.unread", unread) else null,
            ).joinToString(" · ")
            val where = listOfNotNull(
                listName ?: if (listId.isEmpty()) formsCopy(session, "table.noList") else null,
                if (origin.isEmpty()) formsCopy(session, "table.notLive")
                else android.net.Uri.parse(origin).authority ?: origin,
            ).joinToString(" · ")
            NessieListRow(
                row.clientMarketingLabel(),
                subtitle = listOf(row.text("title"), standing, where).filter(String::isNotBlank).joinToString("\n"),
                subtitleLines = 4,
                isEmphasized = unread > 0,
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/comms/contact-forms/${segment(row.id)}") },
            )
        }
    }
}

/** Where a form stands, under its name: who has come through it, and the website it is on. */
@Composable
internal fun FormStanding(session: PageSession, form: JSONObject, signup: Boolean) {
    val integer = java.text.NumberFormat.getIntegerInstance(session.copy.locale)
    val counts = form.obj("counts")
    if (form.text("blocked").isEmpty()) PageNote(if (signup) {
        newsletterCopy(session, "forms.standing", "added" to integer.format(counts.optInt("added")),
            "pending" to integer.format(counts.optInt("pending")))
    } else {
        formsCount(session, "table.messages", counts.optInt("total")) + " · " +
            formsCount(session, "table.unread", counts.optInt("unread"))
    })
    val installation = form.optJSONObject("installation")
    val origins = installation?.optJSONArray("origins")
    PageNote(if (installation == null || origins == null) newsletterCopy(session, "forms.installation.none")
    else newsletterCopy(session, "forms.installation.live",
        "site" to (0 until origins.length()).joinToString { origins.optString(it) },
        "when" to session.copy.date(installation.text("lastSeenAt"))))
}

/**
 * The form as its visitor meets it: its words and its boxes, drawn with the app's own controls.
 * Nothing in it can be filled in or sent.
 */
@Composable
internal fun FormPreview(session: PageSession, form: JSONObject) {
    NessieSection(title = formsCopy(session, "preview.title")) {
        NessiePageHeader(form.text("title"), subtitle = form.text("description").ifEmpty { null })
        for (field in form.rows("fields")) key(field.text("tag")) {
            val label = field.text("label") + if (field.optBoolean("required")) " *" else ""
            when (field.text("kind")) {
                "checkbox", "consent" -> PageNote("☐ $label")
                "select", "choice", "radio", "checkboxes" -> {
                    PageNote(label)
                    val mark = if (field.text("kind") == "checkboxes") "☐ " else "○ "
                    for (option in field.rows("options")) PageNote(mark + option.text("label"))
                }
                else -> NessiePageMargin {
                    NessieFormField(label) {
                        if (field.text("kind") == "textarea") NessieTextArea("", {}, "", enabled = false)
                        else NessieTextField("", {}, "", enabled = false)
                    }
                }
            }
        }
        PageButton(form.text("buttonLabel"), enabled = false) {}
    }
    PageNote(formsCopy(session, "preview.note"))
}
