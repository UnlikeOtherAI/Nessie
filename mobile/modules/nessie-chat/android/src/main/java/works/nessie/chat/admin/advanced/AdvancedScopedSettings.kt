package works.nessie.chat

import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** One setting as an organisation or a team sees it: its value, where it was set and who may change it. */
internal class AdvancedSetting(val raw: JSONObject) {
    val canEdit = raw.optBoolean("canEdit")
    val lockedHere = raw.optBoolean("lockedHere")
    val lockedAtScope = raw.text("lockedAtScope")
    val setAtScope = raw.text("setAtScope")
    val on = raw.optBoolean("value")
}

internal suspend fun AdminSession.advancedSetting(key: String, scope: String, team: String? = null): AdvancedSetting? {
    val path = advancedPath("/api/v1/workflows/settings/scoped", "keys" to key, "scope" to scope, "teamId" to team)
    return get(path).rows("settings").firstOrNull { it.text("key") == key }?.let(::AdvancedSetting)
}

internal suspend fun AdminSession.writeAdvancedSetting(
    key: String, scope: String, value: Any?, locked: Boolean, team: String? = null,
) {
    val body = JSONObject().put("scope", scope).put("locked", locked).put("teamId", team ?: JSONObject.NULL)
    if (value != null) body.put("value", value)
    put("/api/v1/workflows/settings/scoped/" + segment(key), body)
}

/** The one answer on who administers the organisation: allowed, forbidden or unavailable. */
internal suspend fun AdminSession.advancedAdministration(): String =
    get("/api/v1/identity/organizations/current").obj("administration").text("status")

/** Up to three owners or admins to ask, by the names people know them by. */
internal suspend fun AdminSession.advancedAdministrators(): List<String> = try {
    envelope("/api/v1/identity/users").rows("data").filter {
        it.id != viewer.userId && it.text("deactivatedAt").isEmpty() && it.text("role") in listOf("owner", "admin")
    }.map { it.text("displayName").trim().ifEmpty { it.text("email").trim() } }.filter { it.isNotEmpty() }.take(3)
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    emptyList()
}

internal fun advancedAsk(session: AdminSession, names: List<String>): String =
    if (names.isEmpty()) session.adminText("settings.adminContact.askAnyone")
    else session.adminText("settings.adminContact.askNamed", "names" to AdvancedCopy(session).list(names, or = true))
