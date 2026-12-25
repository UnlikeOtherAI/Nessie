package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

private val contactFieldKinds = listOf("text", "textarea", "phone", "select", "radio", "checkbox", "checkboxes")
private val choiceFieldKinds = setOf("choice", "select", "radio", "checkboxes")
private val fieldTags = mapOf("text" to "TEXT", "textarea" to "MESSAGE", "phone" to "PHONE", "radio" to "CHOICE",
    "select" to "OPTION", "checkbox" to "TICK", "checkboxes" to "TICKS", "consent" to "MARKETING")

@Composable
internal fun FormFields(
    session: PageSession,
    form: JSONObject,
    signup: Boolean,
    properties: List<JSONObject>,
    actions: PageActions,
    patch: (JSONObject) -> Unit,
) {
    fun label(key: String) = formsCopy(session, key)
    // The sentence beside a consent box is read by the form's visitor, so it starts in the form's language.
    val context = androidx.compose.ui.platform.LocalContext.current
    val consent = remember(form.text("language")) {
        PageCopy.read(context, form.text("language"), false).text("ClientsForms", "consentSentence")
    }
    val originals = form.rows("fields")
    var fields by remember(form.id, form.optJSONArray("fields")?.toString()) { mutableStateOf(originals) }
    fun replace(index: Int, field: JSONObject) {
        fields = fields.toMutableList().apply { set(index, field) }
    }
    fun nextTag(base: String): String {
        val used = fields.map { it.text("tag") }.toSet()
        return (sequenceOf(base) + (2..99).asSequence().map { "${base}_$it" }).first { it !in used }
    }
    val mappedKeys = fields.map { it.text("propertyKey") }.toSet()
    val available = properties.filter { it.text("key").isNotBlank() && it.text("identity") != "email" }
    val signupProperties = available.filter { it.optBoolean("isName") }
    NessieSection(title = label("setup.fields.title")) {
        for ((index, row) in fields.withIndex()) key(row.text("tag")) {
            val kind = row.text("kind")
            val isEmail = row.text("tag") == "EMAIL" || kind == "email"
            val isConsent = kind == "consent"
            var expanded by remember { mutableStateOf(false) }
            ClientMarketingLink(row.text("label")) { expanded = !expanded }
            if (expanded) {
                ClientMarketingField(label(if (isConsent) "fields.sentence" else "fields.label"), row.text("label"), {
                    replace(index, JSONObject(row.toString()).put("label", it.take(if (signup) 60 else 200)))
                })
                if (!isEmail && !isConsent) {
                    if (signup) {
                        ClientMarketingChoice(session.copy.text("ClientsNewsletter", "forms.fields.property"),
                            row.text("propertyKey"), signupProperties.map { it.text("key") to it.clientMarketingLabel() }) { key ->
                            signupProperties.firstOrNull { it.text("key") == key }?.let {
                                replace(index, mapSignupProperty(row, it))
                            }
                        }
                    } else {
                        ClientMarketingChoice(label("fields.kind"), kind, contactFieldKinds.map {
                            it to label("fields.kinds.$it")
                        }) {
                            val next = JSONObject(row.toString()).put("kind", it)
                            if (it !in choiceFieldKinds) next.put("options", JSONArray())
                            replace(index, next)
                        }
                        ClientMarketingChoice(label("fields.savedTo"), row.text("propertyKey"),
                            listOf("" to label("fields.keptOnly")) + available.map { it.text("key") to it.clientMarketingLabel() }) {
                            replace(index, JSONObject(row.toString()).put("propertyKey", it.ifEmpty { null } ?: JSONObject.NULL))
                        }
                    }
                    if (!signup && kind in choiceFieldKinds) {
                        val options = row.rows("options")
                        ClientMarketingField(label("fields.options"), options.joinToString("\n") { it.text("label") }, {
                            replace(index, JSONObject(row.toString()).put("options", JSONArray(formChoiceOptions(options, it))))
                        }, true)
                    }
                    NessieSwitchRow(label("fields.required"), row.optBoolean("required"), {
                        replace(index, JSONObject(row.toString()).put("required", it))
                    })
                } else PageNote(label(if (isEmail) "fields.emailFixed" else "fields.consentNeverRequired"))
                for ((offset, translation) in listOf(-1 to "fields.moveUp", 1 to "fields.moveDown")) {
                    if (index + offset in fields.indices) {
                        PageButton(session.copy.text("ClientsForms", translation, "label" to row.text("label"))) {
                            fields = fields.toMutableList().apply {
                                java.util.Collections.swap(this, index, index + offset)
                            }
                        }
                    }
                }
                if (!isEmail) PageButton(session.copy.text("ClientsForms", "fields.remove", "label" to row.text("label"))) {
                    fields = fields.toMutableList().apply { removeAt(index) }
                }
            }
        }

        if (signup && fields.size < 12 && signupProperties.count { it.text("key") in mappedKeys } < 2) {
            ClientMarketingChoice(label("fields.add"), "", signupProperties.filter { it.text("key") !in mappedKeys }.map {
                it.text("key") to it.clientMarketingLabel()
            }) { key ->
                val target = signupProperties.firstOrNull { it.text("key") == key } ?: return@ClientMarketingChoice
                val base = key.uppercase(Locale.ROOT).replace(Regex("[^A-Z0-9_]"), "_")
                    .replace(Regex("^[^A-Z]+"), "").take(20).takeIf { it.length >= 2 } ?: "FIELD"
                fields = fields + mapSignupProperty(clientMarketingBody("tag" to nextTag(base),
                    "help" to "", "label" to target.clientMarketingLabel(), "required" to false), target)
            }
        }
        if (!signup && fields.size < 20) {
            val kinds = contactFieldKinds + if (fields.none { it.text("kind") == "consent" }) listOf("consent") else emptyList()
            ClientMarketingChoice(label("fields.add"), "", kinds.map { it to label("fields.kinds.$it") }) { kind ->
                val words = if (kind == "consent") consent else label("fields.kinds.$kind")
                fields = fields + clientMarketingBody("tag" to nextTag(fieldTags.getValue(kind)), "kind" to kind,
                    "label" to words, "help" to "", "required" to false, "options" to JSONArray(), "propertyKey" to null)
            }
        }
    }
    val valid = fields.all { row ->
        row.text("label").isNotBlank() && (row.text("kind") !in choiceFieldKinds ||
            row.rows("options").let { it.isNotEmpty() && it.size <= 50 && it.all { option ->
                option.text("label").isNotBlank() && option.text("label").length <= 200
            } })
    }
    if (fields != originals) PageButton(label("save"), actions.busy == null && valid) {
        patch(clientMarketingBody("fields" to JSONArray(fields)))
    }
}

private fun mapSignupProperty(row: JSONObject, property: JSONObject): JSONObject {
    val kind = when (property.text("type")) {
        "phone" -> "phone"
        "enum" -> "choice"
        else -> "text"
    }
    return JSONObject(row.toString()).put("propertyKey", property.text("key")).put("kind", kind)
        .put("options", if (kind == "choice") property.optJSONArray("options") ?: JSONArray() else JSONArray())
}

private fun formChoiceOptions(options: List<JSONObject>, words: String): List<JSONObject> {
    val remaining = options.toMutableList()
    val used = options.map { it.text("value") }.toMutableSet()
    return words.lines().map(String::trim).filter(String::isNotEmpty).map { label ->
        val existing = remaining.indexOfFirst { it.text("label") == label }
        if (existing >= 0) remaining.removeAt(existing)
        else {
            val basic = java.text.Normalizer.normalize(label, java.text.Normalizer.Form.NFD).lowercase(Locale.ROOT)
                .replace(Regex("\\p{M}"), "").replace(Regex("[^a-z0-9]+"), "-").trim('-').take(60).ifEmpty { "option" }
            val value = (sequenceOf(basic) + generateSequence(2) { it + 1 }.map { "$basic-$it" }).first(used::add)
            clientMarketingBody("label" to label, "value" to value)
        }
    }
}
