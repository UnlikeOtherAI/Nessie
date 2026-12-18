package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Locale

private val widgetLocaleTags = listOf("en-GB", "en-US", "cs", "de", "es", "fr", "it")
private val widgetCopySlots = listOf("label", "title", "welcome", "consentText", "placeholder", "send", "startChatting",
    "closeChat", "name", "email", "optional", "readThem", "statusAgent", "statusPeople", "statusPerson",
    "statusLeaveMessage", "poweredBy", "sendFailed", "retry", "closed", "startNew", "replyByEmail", "handedOver",
    "joined", "typing", "newMessage", "nameRequired", "emailRequired", "emailInvalid", "consentRequired", "consentChanged")

@Composable
internal fun ClientsAccountWidgetLanguages(session: PageSession, settings: JSONObject, actions: PageActions,
    save: (JSONObject) -> Unit) {
    fun label(key: String) = clientsAccountsCopy(session, "web.translations.$key")
    fun patch(key: String, value: Any) = save(JSONObject(settings.toString()).put(key, value))
    var showing by remember { mutableStateOf(false) }
    var language by remember { mutableStateOf("en-GB") }
    var newLanguage by remember { mutableStateOf("") }
    PageButton(label("title")) { showing = !showing }
    if (!showing) return
    val website = settings.text("mode") == "website"
    val translations = settings.obj("translations")
    val languages = (widgetLocaleTags + translations.keys().asSequence().toList() + language).distinct().sorted()
        .map { it to Locale.forLanguageTag(it).getDisplayName(session.copy.locale).ifEmpty { it } }
    ClientMarketingChoice(label("mode"), if (website) "website" else "nessie",
        listOf("nessie" to label("nessie"), "website" to label("website"))) { patch("mode", it) }
    ClientMarketingChoice(label("fallback"), settings.text("fallbackLanguage").ifEmpty { "en-GB" }, languages) {
        patch("fallbackLanguage", it)
    }
    if (!website) {
        ClientMarketingChoice(label("editLanguage"), language, languages) { language = it }
        ClientMarketingField(label("languageTag"), newLanguage, { newLanguage = it })
        val tag = Locale.forLanguageTag(newLanguage.trim()).toLanguageTag()
        PageButton(label("addLanguage"), tag != "und" && !translations.has(tag) && actions.busy == null) {
            patch("translations", JSONObject(translations.toString()).put(tag, JSONObject()))
            language = tag
            newLanguage = ""
        }
    }
    val current = if (website) settings.obj("keys") else translations.obj(language)
    for (slot in widgetCopySlots) key(language, website, slot) {
        val key = when (slot) {
            "label" -> "web.look.label"
            "title" -> "web.look.panelTitle"
            "welcome" -> "web.look.welcome"
            "consentText" -> "web.intake.consentText"
            else -> "widgetWords.$slot"
        }
        ClientsAccountSavedField(session, key, current.text(slot), actions, multiline = true) {
            val next = JSONObject(current.toString())
            if (it.isBlank()) next.remove(slot) else next.put(slot, it)
            if (website) patch("keys", next)
            else patch("translations", JSONObject(translations.toString()).put(language, next))
        }
    }
}
