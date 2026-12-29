package works.nessie.chat

import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieMarkName

/**
 * Whose service a mailbox or a conversation is, as the web decides it (`mailProviderOf`, `CommsProviderMark`).
 * A provider becomes a picture here and nowhere else.
 */
internal fun mailProviderMark(source: String, address: String): NessieMarkName {
    if (source == "gmail") return NessieMarkName.Gmail
    val domain = address.substringAfterLast('@').trim().lowercase()
    val label = if ('.' in domain) domain.substringBefore('.') else ""
    return when {
        domain == "gmail.com" || domain == "googlemail.com" -> NessieMarkName.Gmail
        domain in setOf("hotmail.com", "live.com", "msn.com", "outlook.com") ||
            label in setOf("hotmail", "live", "outlook") -> NessieMarkName.Outlook
        label == "yahoo" || label == "ymail" || domain == "rocketmail.com" -> NessieMarkName.YahooMail
        domain in setOf("icloud.com", "mac.com", "me.com") -> NessieMarkName.Icloud
        else -> NessieMarkName.Envelope
    }
}

/** The network a Clients account or conversation arrived through. A Facebook Page's messages are Messenger's. */
internal fun commsProviderMark(provider: String): NessieMarkName = when (provider) {
    "email" -> NessieMarkName.Envelope
    "sms" -> NessieMarkName.Sms
    "facebook" -> NessieMarkName.Messenger
    "instagram" -> NessieMarkName.Instagram
    "whatsapp" -> NessieMarkName.Whatsapp
    else -> NessieMarkName.WebChat
}

/** A newsletter's social page, by its network's name. */
internal fun socialNetworkMark(network: String): NessieMarkName = if (network == "email") NessieMarkName.Envelope
else NessieMarkName.entries.find { it.name.equals(network, ignoreCase = true) } ?: NessieMarkName.Website

/** The Google product a capability grants access to (`PRODUCT_FOR_CAPABILITY`), by its id's first part. */
internal fun googleCapabilityMark(capability: String): NessieMarkName? = when (capability.substringBefore('.')) {
    "calendar" -> NessieMarkName.GoogleCalendar
    "contacts" -> NessieMarkName.Contacts
    "docs" -> NessieMarkName.Docs
    "drive" -> NessieMarkName.Drive
    "gmail" -> NessieMarkName.Gmail
    "meet" -> NessieMarkName.Meet
    "sheets" -> NessieMarkName.Sheets
    "slides" -> NessieMarkName.Slides
    else -> null
}

/** A computer's system. Null for one this app has no mark for. */
internal fun systemMark(platform: String): NessieMarkName? = when (platform) {
    "macos" -> NessieMarkName.Apple
    "windows" -> NessieMarkName.Windows
    "linux" -> NessieMarkName.Linux
    else -> null
}

private val modelMakers = mapOf(
    "anthropic" to NessieMarkName.Anthropic, "google" to NessieMarkName.Gemini,
    "openai" to NessieMarkName.OpenaiRings, "xai" to NessieMarkName.Xai, "muse" to NessieMarkName.Muse,
)

private val namedMakers = listOf(
    NessieMarkName.Meta to listOf("llama", "meta"), NessieMarkName.Github to listOf("github", "copilot"),
    NessieMarkName.Aws to listOf("bedrock", "nova", "aws"),
    NessieMarkName.Microsoft to listOf("phi", "azure", "microsoft"),
    NessieMarkName.Cloudflare to listOf("cloudflare"),
)

/** Who makes a model (`ModelVendorLogo`): the maker's own mark, else one its name gives away. */
internal fun modelVendorMark(vendor: String, name: String): NessieMarkName? = modelMakers[vendor]
    ?: namedMakers.find { (_, words) -> words.any { it in name.lowercase() } }?.first

/** The provider of a T3 session or model, as the web's `T3ProviderIcon` reads it. An unknown one has no mark. */
internal fun t3ProviderMark(provider: String): NessieMarkName? {
    val key = provider.lowercase()
    return t3ProviderMarks.firstOrNull { (words) -> words.any { it in key } }?.second
        // Two short names, which other words could contain.
        ?: mapOf("fx" to NessieMarkName.Fx, "pi" to NessieMarkName.Pi)[key.takeWhile(Char::isLetter)]
}

// The first that matches counts: GitHub Copilot runs other makers' models, and ACP carries any agent.
private val t3ProviderMarks = listOf(
    listOf("copilot") to NessieMarkName.GithubCopilot,
    listOf("antigravity", "gemini") to NessieMarkName.Gemini,
    listOf("claude", "anthropic") to NessieMarkName.Claude,
    listOf("acp") to NessieMarkName.Acp,
    listOf("cursor") to NessieMarkName.Cursor,
    listOf("opencode") to NessieMarkName.Opencode,
    listOf("codex", "openai", "gpt") to NessieMarkName.Openai,
    listOf("grok", "xai") to NessieMarkName.Xai,
    listOf("muse") to NessieMarkName.Muse,
    listOf("kiro") to NessieMarkName.Kiro,
)

/** The web's `T3ProviderIcon` as a row draws it, with its terminal and neutral fallbacks. */
internal fun t3ProviderLeading(provider: String): NessieRowLeading =
    t3ProviderMark(provider)?.let { NessieRowLeading.Mark(it) } ?: NessieRowLeading.Icon(
        if ("terminal" in provider.lowercase()) NessieIconName.Terminal else NessieIconName.Bot,
    )

private val t3ProviderNames = mapOf(
    "antigravity" to "Antigravity", "codex" to "Codex (OpenAI)", "openai" to "OpenAI",
    "claudeAgent" to "Claude Code", "claude" to "Claude Code", "acpRegistry" to "ACP Agent", "gemini" to "Gemini",
)

/** The provider's name as the web's session composer gives it: the computer's label first. */
internal fun t3ProviderName(provider: String, label: String): String =
    label.ifBlank { t3ProviderNames[provider] ?: provider }

