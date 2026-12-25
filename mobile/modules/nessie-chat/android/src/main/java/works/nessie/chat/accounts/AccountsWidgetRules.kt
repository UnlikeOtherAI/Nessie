package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import works.nessie.ui.*

/** Step 2: what a visitor is asked for before their first message goes. */
@Composable
internal fun AccountsWidgetIntake(context: AccountsWidgetContext) {
    fun label(key: String) = context.label(key)
    val intake = context.widget.obj("intake")
    val consent = intake.obj("consent")
    val identity = context.widget.optJSONObject("crmIdentity")

    @Composable
    fun ask(field: String) = ClientMarketingChoice(label("web.intake.$field"), intake.text(field),
        listOf("off", "optional", "required").map { it to label("web.intake.asks.$it") }) {
        context.intake(field, it)
    }

    NessieSection(title = label("web.intake.title")) {
        PageNote(label("web.intake.lead"))
        ask("name")
        ask("email")
        if (intake.text("email") != "off") PageNote(
            if (identity == null) label("web.intake.emailHelpNoIdentity")
            else context.label("web.intake.emailHelpAs", "name" to identity.text("name")))
        ClientsSwitchRow(label("web.intake.consent"), consent.optBoolean("required"), {
            context.consent("required", it)
        }, context.refused, detail = label("web.intake.consentHelp"))
        if (consent.optBoolean("required")) {
            AccountsSetting(label("web.intake.consentText"), consent.text("text"),
                { context.consent("text", it.trim()) }, limit = 300, rule = label("web.look.required"),
                multiline = true, valid = String::isNotBlank)
            AccountsSetting(label("web.intake.consentUrl"), consent.text("url"),
                { context.consent("url", it.trim().ifEmpty { null }) }, help = label("web.intake.consentUrlHelp"),
                placeholder = "https://", rule = label("web.intake.consentUrlInvalid"), keyboard = KeyboardType.Uri,
                valid = ::accountsWidgetAddress)
        }
    }
}

private fun accountsWidgetAddress(value: String): Boolean {
    if (value.isBlank()) return true
    val url = Uri.parse(value.trim())
    return url.scheme in listOf("https", "http") && !url.host.isNullOrEmpty()
}

/** Step 4: where the bubble may load and how much an agent may answer on its own. */
@Composable
internal fun AccountsWidgetLimits(context: AccountsWidgetContext) {
    fun label(key: String) = context.label(key)
    val limits = context.widget.obj("limits")
    val domains = limits.accountStrings("allowedDomains")
    var fixed by remember { mutableStateOf(false) }
    NessieSection(title = label("web.limits.title")) {
        AccountsWidgetRefused(context, domains)
        AccountsWidgetDomains(context, domains)
        AccountsSetting(label("web.limits.autoRepliesPerDay"), limits.optInt("autoRepliesPerDay").toString(),
            { context.limits("autoRepliesPerDay", it.toInt()) }, help = label("web.limits.autoRepliesHelp"),
            limit = 5, rule = label("web.limits.autoRepliesRule"), keyboard = KeyboardType.Number,
            valid = { it.toIntOrNull() in 1..10_000 })
        PageNote(context.label("web.limits.autoRepliesUsed",
            "used" to context.widget.optInt("autoRepliesToday")))
        ClientsSwitchRow(label("web.limits.pause"), limits.optBoolean("autoRepliesPaused"), {
            context.limits("autoRepliesPaused", it)
        }, context.refused, detail = label("web.limits.pauseHelp"))
        // The bounds that are not settings, named so nobody hunts for a control. They are the server's constants.
        NessieDisclosure(label("web.limits.fixed"), fixed, { fixed = it }) {
            for ((key, count) in listOf("messages" to 10, "addressMessages" to 30, "length" to 2000,
                "conversations" to 20, "open" to 3)) {
                PageNote("• " + context.label("web.limits.fixedList.$key", "count" to count))
            }
            PageNote("• " + context.label("web.limits.fixedList.perConversation", "hour" to 8, "day" to 30))
        }
    }
}

@Composable
private fun AccountsWidgetRefused(context: AccountsWidgetContext, domains: List<String>) {
    val attempt = context.widget.obj("seen").obj("refused")
    val host = accountsWidgetHost(attempt.text("origin")) ?: return
    if (host in domains) return
    AccountsWarning(context.label("web.limits.refused", "origin" to host,
        "when" to accountsAgo(context.session, attempt.text("at"))))
    PageButton(context.label("web.limits.addRefused", "domain" to host)) {
        context.limits("allowedDomains", accountsWidgetArray(domains + host))
    }
}

@Composable
private fun AccountsWidgetDomains(context: AccountsWidgetContext, domains: List<String>) {
    fun label(key: String) = context.label(key)
    var adding by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    PageNote(label("web.limits.domains") + ". " + label("web.limits.domainsHelp"))
    if (domains.isEmpty()) AccountsWarning(label("web.limits.domainsEmpty"))
    for (domain in domains) PageButton(context.label("web.limits.removeDomain", "domain" to domain)) {
        context.limits("allowedDomains", accountsWidgetArray(domains - domain))
    }
    AccountsField(label("web.limits.domains"), adding, { adding = it; problem = null }, error = problem,
        placeholder = label("web.limits.domainPlaceholder"), keyboard = KeyboardType.Uri)
    PageButton(label("web.limits.addDomain"), adding.isNotBlank()) {
        val domain = accountsWidgetDomain(adding)
        problem = when {
            domain == null -> label("web.limits.domainInvalid")
            domain in domains -> label("web.limits.domainDuplicate")
            else -> null
        }
        if (domain != null && problem == null) {
            context.limits("allowedDomains", accountsWidgetArray(domains + domain))
            adding = ""
        }
    }
}
