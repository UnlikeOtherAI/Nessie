package works.nessie.chat

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** What a signature holds and how it reads with one person's details in it. */
internal object SignatureContent {
    fun hasContent(template: JSONObject): Boolean {
        val design = template.obj("design")
        return template.text("bodyMarkdown").isNotBlank() || design.optJSONObject("logo") != null ||
            design.optJSONObject("banner") != null || design.text("smallPrint").isNotBlank()
    }

    /** Fills each `{KEY}`; a missing value shows the field's label, so the gap is visible. */
    fun filled(body: String, values: Map<String, String>, fields: List<JSONObject>): String {
        var text = body
        values.forEach { (name, value) -> if (value.isNotEmpty()) text = text.replace("{$name}", value) }
        fields.forEach { text = text.replace("{${it.text("key")}}", it.text("label")) }
        return text
    }
}

/** The signature as text: its body line by line, then its small print. */
@Composable
internal fun SignaturePreviewBlock(session: AdminSession, text: String, smallPrint: String = "") {
    NessiePageMargin {
        text.split('\n').forEachIndexed { index, line ->
            key(index) {
                if (line.isBlank()) {
                    Spacer(Modifier.height(NessieSpace.s8))
                } else {
                    DocsBlocks(session.page, DocsMarkdownReader.read(line).blocks) { destination ->
                        if (destination is DocsDestination.External) session.openExternal(destination.href)
                    }
                }
            }
        }
        if (smallPrint.isNotEmpty()) {
            Spacer(Modifier.height(NessieSpace.s8))
            NessieText(smallPrint, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
    }
}
