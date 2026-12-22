package works.nessie.chat

import android.content.Context
import android.webkit.CookieManager
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/** A slot is a cookie name, never proof of identity. Only the server can issue a new session. */
internal class AndroidSessionStart {
    private fun settings(context: Context) = context.getSharedPreferences("nessie-return", Context.MODE_PRIVATE)

    fun remember(context: Context, data: Map<String, String>, origin: String) {
        val entry = settings(context).edit().clear()
        val slot = data["resumeSlot"]
        if (slot != null && validSlot(slot)) {
            entry.putString("slot", slot).putString("origin", origin).putString("generation", data["generation"])
            for (name in listOf("userId", "organizationId", "teamId", "adminOrigin", "messageLinkEntry")) {
                entry.putString(name, data[name])
            }
        }
        entry.apply()
    }

    /** Called on Expo's background queue after the first native frame and splash transition.
     * The WebView stays unmounted for the whole rotation, including committing Set-Cookie.
     * Neither the cookie nor the issued bearer crosses the React Native bridge. */
    fun restore(context: Context, client: OkHttpClient, origin: String, admin: String, previous: Session? = null): Session? {
        val settings = settings(context)
        val saved = settings.all
        val slot = saved["slot"] as? String ?: return null
        if (!validSlot(slot) || saved["origin"] != origin || saved["adminOrigin"] != admin) return null
        val url = origin.toHttpUrl()
        require(url.isHttps || url.host in setOf("localhost", "127.0.0.1", "::1"))
        require(url.encodedPath == "/" && url.query == null && url.fragment == null && url.username + url.password == "")
        val endpoint = "$origin/api/auth/refresh"
        val name = if (slot.isEmpty()) "nessie_refresh" else "nessie_refresh_$slot"
        val cookies = CookieManager.getInstance()
        val cookie = cookies.getCookie(endpoint)?.split(';')?.map(String::trim)
            ?.singleOrNull { it.startsWith("$name=") && it.length > name.length + 1 } ?: return null
        val request = Request.Builder().url(endpoint).header("Cookie", cookie).header("Origin", admin)
            .header("x-nessie-session-client", "native-android")
            .apply { if (slot.isNotEmpty()) header("x-nessie-account-slot", slot) }
            .post("{}".toRequestBody("application/json".toMediaType())).build()
        val transport = client.newBuilder().retryOnConnectionFailure(false).callTimeout(10, TimeUnit.SECONDS).build()
        val (data, updates) = transport.newCall(request).execute().use { response ->
            val updates = response.headers("Set-Cookie").filter { it.startsWith("$name=") }
            if (response.code == 401 || response.code == 403) throw Rejected()
            if (!response.isSuccessful || updates.isEmpty()) return null
            JSONObject(requireNotNull(response.body).string()).getJSONObject("data") to updates
        }
        val me = data.getJSONObject("me")
        val selection = me.getJSONObject("context")
        val user = me.getJSONObject("user").getString("id")
        val team = selection.getString("teamId")
        val org = selection.getString("organizationId")
        if (settings.all != saved) return null
        if (user != saved["userId"] || team != saved["teamId"] ||
            org != saved["organizationId"] || selection.text("teamInterface") != "work" ||
            selection.optBoolean("bootstrapMode") || !matchesSlot(slot, data.has("accountSlot"),
                if (data.isNull("accountSlot")) null else data.opt("accountSlot"))) throw Rejected()
        val sections = if (selection.isNull("allowedSections")) null else selection.cardStrings("allowedSections").toSet()
        // Channels is always present. Only the other work sections can be disabled.
        val teams = me.rows("memberships").filter { it.text("organizationId") == org }
            .flatMap { it.rows("projects") }.flatMap { it.rows("teams") }.filter { it.text("teamId") == team }
        val label = teams.firstOrNull()?.text("teamName").orEmpty()
        val token = data.text("token").takeIf { it.isNotBlank() } ?: return null
        if (previous != null && (previous.scope != listOf(user, org, team) || previous.slot != slot)) throw Rejected()
        val generation = previous?.grant?.getValue("generation") ?: UUID.randomUUID().toString()
        val grant = mapOf("generation" to generation, "token" to token, "userId" to user,
            "organizationId" to org, "teamId" to team, "adminOrigin" to admin,
            "messageLinkEntry" to (saved["messageLinkEntry"] as? String).orEmpty(),
            "teams" to JSONArray().put(JSONObject().put("id", team).put("label", label)).toString())
        // Check the server identity and the current local selection before changing the shared cookie jar.
        if (settings.all != saved || cookies.getCookie(endpoint)?.split(';')?.map(String::trim)
                ?.singleOrNull { it.startsWith("$name=") } != cookie) return null
        for (update in updates) cookies.setCookie(endpoint, update)
        cookies.flush()
        return Session(origin, grant, sections, slot)
    }

    /** Only the account picker requests all signed-in slots. It needs a public
     * label and user ID, never the slot or cookies in the screen model. */
    fun accounts(client: OkHttpClient, session: Session): List<JSONObject> {
        val endpoint = session.origin + "/api/auth/accounts"
        val header = CookieManager.getInstance().getCookie(endpoint).orEmpty().split(';')
            .map(String::trim).filter {
                val name = it.substringBefore('=')
                name == "nessie_refresh" || name.startsWith("nessie_refresh_") &&
                    name.length > "nessie_refresh_".length && validSlot(name.removePrefix("nessie_refresh_"))
            }.joinToString("; ")
        if (header.isEmpty()) return emptyList()
        val request = Request.Builder().url(endpoint).header("Cookie", header)
            .header("Origin", session.grant.getValue("adminOrigin")).build()
        return client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return emptyList()
            val accounts = JSONObject(requireNotNull(response.body).string()).obj("data").rows("accounts")
            accounts.map { it.obj("user") }.filter { it.id.isNotBlank() && it.id != session.grant["userId"] }
                .distinctBy { it.id }.map { user ->
                    JSONObject().put("user", JSONObject().put("id", user.id)
                        .put("email", user.text("email")).put("avatarUrl", user.text("avatarUrl"))
                        .put("displayName", user.text("displayName").ifBlank { user.text("email") }))
                }
        }
    }

    // A refusal invalidates the cached menu. A network failure can still recover via Admin.
    class Rejected : Exception()

    class Session(val origin: String, val grant: Map<String, String>, val sections: Set<String>?, val slot: String = "") {
        var owner: String? = null
        var parentOwner: String? = null
        var renewedAt: Long? = null
        fun owns(id: String): Boolean = id == owner || id == parentOwner
        fun permits(address: String): Boolean = listOf("channels", "comms", "dev", "projects").any { permits(address, it) }
        // App shortcuts and push URLs are hints. Use the freshly issued policy and
        // require that the address actually belongs to the requested section.
        fun permits(address: String, section: String): Boolean {
            if (address == "/account-menu") return section == "channels"
            val root = address.substringBefore('?').removePrefix("/").substringBefore('/')
            if (root == "compose") return when (address.substringBefore('?')) {
                "/compose/channel", "/compose/project", "/compose/ticket" -> section == "channels"
                "/compose/clients-list", "/compose/clients-contacts", "/compose/clients-channel",
                "/compose/clients-intro" -> section == "comms" && sections?.contains(section) != false
                else -> false
            }
            return when (section) {
                "channels" -> root in setOf("channels", "threads", "unread-messages", "alerts", "search", "news", "feedback")
                "comms" -> root in setOf("comms", "mail", "calendar") && sections?.contains(section) != false
                "dev" -> root == "dev" && sections?.contains(section) != false
                "projects" -> root in setOf("projects", "knowledge-base") && sections?.contains(section) != false
                else -> false
            }
        }

        val scope get() = listOf("userId", "organizationId", "teamId").map { grant.getValue(it) }
    }

    companion object {
        fun isSheet(address: String) = address == "/account-menu" || address.startsWith("/compose/")
        fun clear(context: Context, generation: String? = null) {
            val prefs = context.getSharedPreferences("nessie-return", Context.MODE_PRIVATE)
            if (generation == null || prefs.getString("generation", null) == generation) prefs.edit().clear().apply()
        }
        // Ordinary refreshes rotate the requested cookie without echoing accountSlot.
        // Handoff responses can name a slot explicitly and must never switch this owner.
        internal fun matchesSlot(requested: String, reported: Boolean, slot: Any?): Boolean =
            !reported || (if (requested.isEmpty()) slot == null else requested == slot)

        private fun validSlot(slot: String) = slot.isEmpty() || slot.matches(Regex("[a-f0-9]{16}"))
    }
}
