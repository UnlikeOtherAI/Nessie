package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*

/** Field values are disposable examples. There is no visitor, submit handler or external challenge here. */
@Composable
internal fun FormPreview(session: PageSession, form: JSONObject) {
    val fields = form.rows("fields")
    val style = form.text("style")
    val contents: @Composable () -> Unit = {
        NessiePageHeader(form.text("title"), subtitle = form.text("description"))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val columns = if (style == "horizontal" && maxWidth >= 480.dp) 2 else 1
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                for (group in fields.chunked(columns)) Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                    for (field in group) Box(Modifier.weight(1f)) { FormPreviewField(field) }
                }
            }
        }
        NessieButton(form.text("buttonLabel"), {}, enabled = false, variant = NessieButtonVariant.Primary)
    }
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
        NessieChoiceRow(title, sample.isNotEmpty(), { sample = if (sample.isEmpty()) "yes" else "" },
            kind = NessieChoiceKind.Multiple)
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
