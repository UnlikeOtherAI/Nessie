package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.text.Normalizer
import java.util.Locale

@Composable
internal fun OutreachTemplateFields(session: PageSession, path: String, template: JSONObject, canWrite: Boolean,
    actions: PageActions) {
    fun label(key: String) = outreachCopy(session, "t.fields.$key")
    val fields = template.rows("mergeFields")
    var name by remember(path) { mutableStateOf("") }
    var crm by remember(path) { mutableStateOf(false) }
    var attribute by remember(path) { mutableStateOf("") }
    val key = Normalizer.normalize(name, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase(Locale.ROOT)
        .replace(Regex("[^a-z0-9]+"), "_").replace(Regex("^[^a-z]+|_+$"), "").take(40)
    fun write(next: List<JSONObject>) {
        actions.submitRecovering("mergeFields", {
            templateRefusal(session, it, outreachCopy(session, "t.fields.failed"))
        }) {
            session.exchange(path, "PATCH", clientMarketingBody("mergeFields" to JSONArray(next)))
            name = ""
            attribute = ""
            actions.refresh()
        }
    }

    NessieSection(title = label("title")) {
        PageNote(label("lead"))
        for (builtin in listOf("first_name", "name")) NessieValueRow("{{$builtin}}", label("builtin.$builtin"))
        for (field in fields) {
            val source = field.text("source")
            val descriptor = when {
                source.startsWith("crm:") -> outreachCopy(session, "t.fields.fromCrm", "attribute" to source.drop(4))
                source == "custom" -> label("perBatch")
                else -> label("builtin." + source.removePrefix("builtin:"))
            }
            NessieValueRow(field.clientMarketingLabel() + " · {{${field.text("key")}}}", descriptor)
            if (canWrite) PageButton(label("remove"), actions.busy == null) {
                write(fields.filterNot { it.text("key") == field.text("key") })
            }
        }
        if (!canWrite) return@NessieSection
        ClientMarketingField(label("name"), name, { name = it.take(60) })
        ClientMarketingChoice(label("source"), if (crm) "crm" else "custom",
            listOf("custom" to label("perBatch"), "crm" to label("crm"))) { crm = it == "crm" }
        var attributeValid = !crm
        if (crm) {
            val options = readPage(path to "attributes", actions.version) {
                val authorities = session.get("$clientMarketingApi/crm-authorities").rows("authorities")
                val types = setOf("text", "textarea", "number", "decimal", "boolean", "date", "datetime", "email",
                    "phone", "url", "select", "personal_name")
                authorities.filter { it.text("teamId") == session.route.team }.flatMap {
                    val provider = segment(it.text("provider"))
                    require(provider.isNotEmpty())
                    session.get("$clientMarketingApi/crm-records/contacts/$provider/${segment(session.route.team)}/schema")
                        .rows("fields").filter { row -> row.text("type") in types &&
                            row.text("key").matches(Regex("[A-Za-z0-9_.-]{1,80}")) }
                }.map { it.text("key") to it.clientMarketingLabel() }.distinctBy { it.first }
            }
            if (options.failed) NessieErrorState(outreachCopy(session, "t.page.loadFailed"), onRetry = actions::refresh)
            val values = options.value.orEmpty()
            if (options.value?.isEmpty() == true) PageNote(label("noCrmFields"))
            ClientMarketingChoice(label("attribute"), attribute, values) { attribute = it }
            attributeValid = values.any { it.first == attribute }
        }
        val valid = key.isNotEmpty() && key !in listOf("name", "first_name") && fields.none { it.text("key") == key } &&
            attributeValid
        PageButton(outreachCopy(session, if (key.isEmpty()) "t.fields.add" else "t.fields.addNamed", "key" to key),
            valid && actions.busy == null) {
            write(fields + clientMarketingBody("key" to key, "label" to name.trim(),
                "source" to if (crm) "crm:$attribute" else "custom"))
        }
    }
}
