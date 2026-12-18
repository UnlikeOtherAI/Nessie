package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

internal fun widgetPreviewWord(localization: JSONObject, locale: String, key: String, fallback: String): String {
    val translations = localization.obj("translations")
    return listOf(locale, locale.take(2), localization.text("fallbackLanguage"))
        .firstNotNullOfOrNull { translations.obj(it).text(key).takeIf(String::isNotBlank) } ?: fallback
}

/** Preview state stays local. Opening the panel must never start a visitor session. */
@Composable
internal fun WidgetPreview(session: PageSession, appearance: JSONObject, intake: JSONObject) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    var state by remember { mutableStateOf("closed") }
    var language by remember { mutableStateOf("en-GB") }
    fun word(key: String, fallback: String = appearance.text(key)) =
        widgetPreviewWord(appearance.obj("localization"), language, key, fallback)
    NessieSegmentedControl(label("web.preview.title"), state, { state = it },
        listOf("closed", "form", "chat").map { NessieOption(it, label("web.preview.states.$it")) })
    val languageName = label("web.look.languages.$language")
    ClientMarketingChoice(clientsAccountsCopy(session, "web.preview.language", "language" to languageName), language,
        listOf("cs", "de", "en-GB", "en-US", "es", "fr", "it").map {
            it to label("web.look.languages.$it")
        }) { language = it }

    val palette = NessieTheme.palette.applying(mapOf(NessieColorRole.Accent to appearance.text("accent")))
    CompositionLocalProvider(LocalNessiePalette provides palette) {
        if (state != "closed") NessieInset {
            NessiePageHeader(word("title"), subtitle = word("welcome"))
            if (state == "form") {
                for (field in listOf("name", "email")) if (intake.text(field) != "off") key(field) {
                    val title = word(field, label("web.intake.$field"))
                    var sample by remember { mutableStateOf("") }
                    NessieFormField(title, isRequired = intake.text(field) == "required") {
                        NessieTextField(sample, { sample = it }, title)
                    }
                }
                val consent = intake.obj("consent")
                if (consent.optBoolean("required")) {
                    var checked by remember { mutableStateOf(false) }
                    NessieChoiceRow(word("consentText", consent.text("text")), checked, { checked = !checked },
                        kind = NessieChoiceKind.Multiple)
                }
            } else {
                var sample by remember { mutableStateOf("") }
                NessieTextField(sample, { sample = it }, word("placeholder", label("widgetWords.placeholder")))
            }
        }
        val left = appearance.text("position") == "bottom-left"
        Box(Modifier.fillMaxWidth(), contentAlignment = if (left) Alignment.CenterStart else Alignment.CenterEnd) {
            val mark = appearance.obj("icon")
            val emoji = mark.text("emoji").takeIf { mark.text("kind") == "emoji" }.orEmpty()
            val icon = when (mark.text("name")) {
                "message" -> NessieIconName.Mail
                "help" -> NessieIconName.CircleHelp
                "sparkle" -> NessieIconName.Sparkles
                "wave" -> NessieIconName.Hand
                else -> NessieIconName.Message
            }
            val title = word("label").ifBlank { word("title") }
            val toggle = { state = if (state == "closed") "form" else "closed" }
            val pill = appearance.text("shape") == "pill"
            if (pill || emoji.isNotBlank()) {
                val text = listOf(emoji, if (pill) title else "").filter(String::isNotBlank).joinToString(" ")
                NessieButton(text, toggle, icon = icon.takeIf { emoji.isBlank() }, variant = NessieButtonVariant.Primary)
            } else NessieIconButton(icon, title, toggle, variant = NessieIconButtonVariant.Filled)
        }
    }
}
