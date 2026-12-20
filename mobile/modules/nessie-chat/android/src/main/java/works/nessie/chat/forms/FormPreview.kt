package works.nessie.chat

import android.text.Html
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

// The two bundled publication renderers share these exact hooks. Read the
// published order, language-specific labels, challenge and submit copy from the
// offline document. Keep typed field definitions for options and validation.
// Do not interpret arbitrary HTML, scripts, URLs or hidden anti-spam inputs.
internal fun publicationPreview(document: String, form: JSONObject): JSONObject? {
    val markup = mailBodyMarkup(document)
    fun decode(text: String) = Html.fromHtml(text, Html.FROM_HTML_MODE_COMPACT).toString().trim()
    fun textAt(start: String, end: String) = decode(markup.substringAfter(start, "").substringBefore(end, ""))
    val title = textAt("""<h2 class="nessie-title">""", "</h2>")
    val description = textAt("""<p class="nessie-description">""", "</p>")
    val style = markup.substringAfter(" nessie-signup--", "").substringBefore('"')
    val submit = markup.substringAfter("""<input type="submit" """, "")
    val button = decode(submit.substringAfter("value=\"", "").substringBefore('"'))
    val byTag = form.rows("fields").associateBy { it.text("tag") }
    val fields = markup.split("data-nessie-field=\"").drop(1).map {
        byTag[decode(it.substringBefore('"'))] ?: return null
    }
    if (title.isEmpty() || button.isEmpty() || style !in setOf("classic", "horizontal", "unstyled") ||
        fields.isEmpty() || fields.size != byTag.size || fields.distinct().size != fields.size) return null
    val challenge = when {
        "class=\"nessie-challenge cf-turnstile\"" in markup -> "Cloudflare Turnstile"
        "class=\"nessie-challenge h-captcha\"" in markup -> "hCaptcha"
        else -> ""
    }
    return JSONObject().put("title", title).put("description", description).put("style", style)
        .put("buttonLabel", button).put("fields", JSONArray(fields)).put("challengeName", challenge)
        .put("accepting", form.isNull("blocked"))
        .put("requiredNote", textAt("""<div class="indicates-required">""", "</div>"))
}

/** Field values are disposable examples. There is no visitor, submit handler or external challenge here. */
@Composable
internal fun FormPreview(session: PageSession, form: JSONObject) {
    val fields = form.rows("fields")
    val style = form.text("style")
    val contents: @Composable () -> Unit = {
        NessiePageHeader(form.text("title"), subtitle = form.text("description"))
        CardText(form.text("requiredNote"))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val columns = if (style == "horizontal" && maxWidth >= 480.dp) 2 else 1
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                for (group in fields.chunked(columns)) Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                    for (field in group) Box(Modifier.weight(1f)) { FormPreviewField(field) }
                }
            }
        }
        if (form.text("challengeName").isNotEmpty()) {
            NessieValueRow(formsCopy(session, "protection.challenge"), form.text("challengeName"))
        }
        NessieButton(form.text("buttonLabel"), {}, enabled = false, variant = NessieButtonVariant.Primary)
    }
    PageNote(formsCopy(session, if (form.optBoolean("accepting")) "status.open" else "status.blocked"))
    if (style == "unstyled") contents() else NessieInset { contents() }
    PageNote(session.copy("forms.preview.local"))
}

@Composable
private fun FormPreviewField(field: JSONObject) {
    val kind = field.text("kind")
    val title = field.text("label")
    val placeholder = field.text("placeholder")
    var sample by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(emptySet<String>()) }
    val name = Modifier.semantics { contentDescription = title }
    val options = field.rows("options").map { NessieOption(it.text("value"), it.text("label")) }
    if (kind == "checkbox" || kind == "consent") {
        NessieChoiceRow(if (field.optBoolean("required")) "$title *" else title, sample.isNotEmpty(),
            { sample = if (sample.isEmpty()) "yes" else "" }, kind = NessieChoiceKind.Multiple)
        CardText(field.text("help"))
        return
    }
    NessieFormField(title, isRequired = field.optBoolean("required"), help = field.text("help").ifBlank { null }) {
        when (kind) {
            "radio", "checkboxes" -> for (option in options) {
                val value = option.value
                if (kind == "radio") NessieChoiceRow(option.title, sample == value, { sample = value })
                else NessieChoiceRow(option.title, value in checked, {
                    checked = if (value in checked) checked - value else checked + value
                }, kind = NessieChoiceKind.Multiple)
            }
            "choice", "select" -> NessieSelect(placeholder.ifBlank { title }, sample.ifEmpty { null },
                { sample = it }, options)
            "textarea" -> NessieTextArea(sample, { sample = it }, placeholder, modifier = name)
            else -> NessieTextField(sample, { sample = it }, placeholder, modifier = name)
        }
    }
}
