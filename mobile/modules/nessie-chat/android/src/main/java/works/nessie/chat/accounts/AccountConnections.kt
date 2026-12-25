package works.nessie.chat

import android.net.Uri

/** One permission in a provider's capability catalog, as the picker shows it. The words come from the
 *  Connections catalogue, translated from the web's settings-connections copy. */
internal data class ConnectionCapability(val id: String, val group: String, val adminConsent: Boolean)

/** Google and Microsoft consent, permission by permission, through the provider's own sign-in in the
 *  system browser with a return link only this app can answer. Mirrors ClientsConnections.swift and the
 *  web's CapabilityPicker. */
internal object AccountConnections {
    /** The catalog order is the web picker order. */
    val google: List<ConnectionCapability> = listOf(
        "gmail.read", "gmail.compose", "gmail.send", "gmail.modify", "calendar.read", "calendar.freebusy",
        "calendar.write", "meet.create", "contacts.read", "drive.read", "docs.read", "docs.write",
        "sheets.read", "sheets.write", "slides.read",
    ).map { ConnectionCapability(it, "googleCapability", adminConsent = false) }

    val microsoft: List<ConnectionCapability> = listOf(
        "mail.read", "mail.write", "mail.send", "calendar.read", "calendar.write", "teams.teams.read",
        "teams.channels.read", "teams.channels.send", "teams.chats.read", "teams.chats.send",
        "teams.meetings.create", "onedrive.read", "sharepoint.read", "excel.write",
    ).map { ConnectionCapability(it, "microsoftCapability", adminConsent = false) }

    fun catalog(provider: String): List<ConnectionCapability> = when (provider) {
        "google" -> google
        "microsoft" -> microsoft
        else -> emptyList()
    }

    /** What one person can grant alone; an administrator-only permission stays out of grant-all. */
    fun selfGrantable(provider: String): List<ConnectionCapability> =
        catalog(provider).filter { !it.adminConsent }

    /** The only acceptable consent return: this app's scheme, the callback path, no fragment, exactly the
     *  state this app started with, and this provider's own outcome. The callback carries no code or token,
     *  and nothing here records what a provider hands back. */
    fun callbackValid(callback: Uri, scheme: String, provider: String, state: String): Boolean {
        if (callback.scheme != scheme || callback.host != "consent" || callback.path != "/callback" ||
            callback.userInfo != null || callback.port != -1 || callback.fragment != null) return false
        val names = callback.queryParameterNames
        if (names.size > 3 || !names.all { it in setOf("state", "connected", "error", "provider") }) return false
        if (callback.getQueryParameters("state") != listOf(state)) return false
        if ("connected" in names) return callback.getQueryParameters("connected") == listOf(provider)
        return callback.getQueryParameters("provider") == listOf(provider) &&
            callback.getQueryParameter("error")?.matches(Regex("[a-z_]{1,40}")) == true
    }
}
