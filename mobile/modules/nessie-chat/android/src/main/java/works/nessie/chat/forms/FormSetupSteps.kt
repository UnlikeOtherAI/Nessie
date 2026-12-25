package works.nessie.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*

/** A mailbox as the web names it: its own name with the address, or the address alone. */
internal fun clientsSenderLabel(sender: JSONObject): String {
    val name = sender.text("label")
    val address = sender.text("address")
    return if (name.isEmpty() || name == address) address else "$name ‹$address›"
}

/** Why a form takes nothing, with the link to the tab where that is put right. */
@Composable
internal fun FormBlocked(session: PageSession, form: JSONObject, signup: Boolean) {
    val blocked = form.text("blocked")
    if (blocked.isEmpty()) return
    PageNote(if (signup) newsletterCopy(session, "forms.embed.blocked",
        "reason" to newsletterCopy(session, "forms.blocked.$blocked"))
    else formsCopy(session, "blocked.noList"))
    val home = if (signup) signupHome else formsHome
    PageButton(if (signup) newsletterCopy(session, "forms.embed.blockedLink")
    else formsCopy(session, "embed.blockedLink")) {
        session.open(clientMarketingQuery("$home/${segment(form.id)}", "tab" to "form"))
    }
}

/** The form at the width a site would hold it or a phone's, scaled down to the room there is, as on the web. */
@Composable
internal fun FormWidthPreview(session: PageSession, form: JSONObject, signup: Boolean) {
    fun label(key: String) = if (signup) newsletterCopy(session, key) else formsCopy(session, key)
    var width by remember { mutableStateOf("desktop") }
    ClientMarketingChoice(label("preview.widthLabel"), width,
        listOf("desktop", "phone").map { it to label("preview.width.$it") }) { width = it }
    val page = if (width == "desktop") 640 else 390
    BoxWithConstraints {
        val density = LocalDensity.current
        val scale = (maxWidth.value / page).coerceIn(0.1f, 1f)
        CompositionLocalProvider(LocalDensity provides Density(density.density * scale, density.fontScale)) {
            Column(Modifier.horizontalScroll(rememberScrollState())) {
                Column(Modifier.width(page.dp)) { FormPreview(session, form) }
            }
        }
    }
}
