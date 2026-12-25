package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

private val widgetLocaleTags = listOf("en-GB", "en-US", "cs", "de", "es", "fr", "it")
private val widgetContentSlots = listOf("label", "title", "welcome", "consentText")
private val widgetControlSlots = listOf("placeholder", "send", "startChatting", "closeChat", "name", "email",
    "optional", "readThem", "statusAgent", "statusPeople", "statusPerson", "statusLeaveMessage", "poweredBy",
    "sendFailed", "retry", "closed", "startNew", "replyByEmail", "handedOver", "joined", "typing", "newMessage",
    "nameRequired", "emailRequired", "emailInvalid", "consentRequired", "consentChanged")

/** The site's i18n library stays with the site. The bridge accepts its plain-text results. */
private val widgetAdapter = """
const adapter = {
  locale: i18next.resolvedLanguage || i18next.language,
  translate: (key, locale, values) => i18next.exists(key, { lng: locale })
    ? i18next.t(key, { lng: locale, ...values }) : undefined,
};
window.NessieChatI18n = adapter;
window.NessieChat?.setI18n(adapter);
i18next.on('languageChanged', (locale) => {
  window.NessieChatI18n = { ...adapter, locale };
  window.NessieChat?.setI18n(window.NessieChatI18n);
});
""".trimIndent()

/** The widget's own words in one language, whatever language the app is in. */
@Composable
internal fun accountsWidgetWords(session: PageSession, language: String): (String) -> String {
    val android = LocalContext.current
    val tag = listOf(language, language.take(2)).firstOrNull { it in PageCopy.languages } ?: "en-GB"
    var copy by remember(tag) { mutableStateOf<PageCopy?>(null) }
    LaunchedEffect(tag) { copy = withContext(Dispatchers.IO) { PageCopy.read(android, tag, false) } }
    return { slot -> (copy ?: session.copy).text("ClientsAccounts", "widgetWords.$slot") }
}

private fun widgetLanguageTag(value: String): String? {
    val typed = value.trim()
    if (typed.length > 64 || !Regex("^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$").matches(typed)) return null
    return Locale.forLanguageTag(typed).toLanguageTag().takeIf { it != "und" }
}

@Composable
internal fun ClientsAccountWidgetLanguages(context: AccountsWidgetContext) {
    val session = context.session
    fun label(key: String) = context.label("web.translations.$key")
    val appearance = context.widget.obj("appearance")
    val settings = appearance.obj("localization")
    fun patch(key: String, value: Any) =
        context.appearance("localization", JSONObject(settings.toString()).put(key, value))
    var showing by remember { mutableStateOf(false) }
    var controls by remember { mutableStateOf(false) }
    var connect by remember { mutableStateOf(false) }
    var language by remember { mutableStateOf("en-GB") }
    val website = settings.text("mode") == "website"
    val translations = settings.obj("translations")
    val languages = (widgetLocaleTags + translations.keys().asSequence().toList() + language).distinct().sorted()
        .map { it to Locale.forLanguageTag(it).getDisplayName(session.copy.locale).ifEmpty { it } }
    val words = accountsWidgetWords(session, language)
    val appWords = accountsWidgetWords(session, session.copy.locale.toLanguageTag())

    @Composable
    fun row(slot: String) = key(language, website, slot) {
        val current = if (website) settings.obj("keys") else translations.obj(language)
        val title = when (slot) {
            "label" -> context.label("web.look.label")
            "title" -> context.label("web.look.panelTitle")
            "welcome" -> context.label("web.look.welcome")
            "consentText" -> context.label("web.intake.consentText")
            else -> appWords(slot)
        }
        val own = when (slot) {
            "label", "title", "welcome" -> appearance.text(slot)
            "consentText" -> context.widget.obj("intake").obj("consent").text("text")
            else -> words(slot)
        }
        val limit = if (website) 200 else if (slot == "label") 40 else if (slot == "title") 60 else 300
        AccountsSetting(title, current.text(slot), { typed ->
            val next = JSONObject(current.toString())
            if (typed.isBlank()) next.remove(slot) else next.put(slot, typed.trim())
            if (website) patch("keys", next)
            else patch("translations", JSONObject(translations.toString()).put(language, next))
        }, placeholder = if (website) context.label("web.translations.keyExample", "slot" to slot) else own,
            limit = limit, multiline = !website && (slot == "welcome" || slot == "consentText"))
    }

    NessieDisclosure(label("title"), showing, { showing = it }) {
        ClientMarketingChoice(label("mode"), if (website) "website" else "nessie",
            listOf("nessie" to label("nessie"), "website" to label("website"))) { patch("mode", it) }
        PageNote(label("modeHelp"))
        PageNote(label(if (website) "websiteHelp" else "editHelp"))
        ClientMarketingChoice(context.label("web.look.language"), appearance.text("language"),
            listOf("auto" to context.label("web.look.languageAuto")) +
                widgetLocaleTags.map { it to context.label("web.look.languages.$it") }) {
            context.appearance("language", it)
        }
        PageNote(context.label("web.look.languageHelp"))
        ClientMarketingChoice(label("fallback"), settings.text("fallbackLanguage").ifEmpty { "en-GB" }, languages) {
            patch("fallbackLanguage", it)
        }
        if (website) NessieDisclosure(label("connect"), connect, { connect = it }) {
            PageNote(label("adapterHelp"))
            PageNote(widgetAdapter)
            AccountsCopy(label("example"), session.copy("Copied"), widgetAdapter)
        } else {
            ClientMarketingChoice(label("editLanguage"), language, languages) { language = it }
            AccountsWidgetAddLanguage(context, translations.length(), { translations.has(it) }) { tag ->
                patch("translations", JSONObject(translations.toString()).put(tag, JSONObject()))
                language = tag
            }
        }
        for (slot in widgetContentSlots) row(slot)
        NessieDisclosure(label("controls"), controls, { controls = it }) {
            PageNote(label("placeholderHelp"))
            for (slot in widgetControlSlots) row(slot)
        }
        PageNote(label("disclosure"))
    }
}

@Composable
private fun AccountsWidgetAddLanguage(
    context: AccountsWidgetContext, count: Int, held: (String) -> Boolean, add: (String) -> Unit,
) {
    fun label(key: String) = context.label("web.translations.$key")
    var typed by remember { mutableStateOf("") }
    AccountsField(label("languageTag"), typed, { typed = it }, placeholder = label("languageExample"),
        keyboard = androidx.compose.ui.text.input.KeyboardType.Ascii)
    val tag = widgetLanguageTag(typed)
    PageButton(label("addLanguage"), tag != null && !held(tag) && count < 30) {
        if (tag != null) add(tag)
        typed = ""
    }
}
