package works.nessie.chat

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** The saved order of a person's mailboxes, the same preference the web's Clients menu keeps
 *  under `clients.mailbox-order` (useMailboxOrder.ts). The storage key carries the API origin,
 *  person, organisation and team exactly like the web's scoped content key, so an order saved
 *  on the web applies in the app and the other way round. Mirrors ClientsMailboxOrder.swift. */
internal object MailboxOrder {
    private const val storageKey = "clients.mailbox-order"

    private fun encodeURIComponent(value: String): String {
        val allowed = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
        return buildString {
            for (byte in value.toByteArray(Charsets.UTF_8)) {
                val ch = byte.toInt().toChar()
                if (ch in allowed) append(ch) else append('%').append(String.format("%02X", byte))
            }
        }
    }

    /// `nessie.content.v1:<identity>:clients.mailbox-order`, the web's scopedContentStorageKey.
    private fun preferenceKey(origin: String, user: String, organization: String, team: String): String {
        val identity = JSONArray(listOf(origin.removeSuffix("/"), user, organization, team)).toString()
        return "nessie.content.v1:" + encodeURIComponent(identity) + ":" + storageKey
    }

    private fun preferences(key: String, context: Context) = context.getSharedPreferences(key, Context.MODE_PRIVATE)

    /** The saved ids, unique, in the order the person left them. Absent reads as empty. */
    fun saved(route: PageRoute, context: Context): List<String> =
        read(preferenceKey(route.origin, route.user, route.organization, route.team), context)

    /** The same order for the Clients list, which the app core draws and which holds no route. */
    fun saved(context: Context, origin: String, user: String, organization: String, team: String): List<String> =
        read(preferenceKey(origin, user, organization, team), context)

    private fun read(key: String, context: Context): List<String> {
        val raw = preferences(key, context).getString(storageKey, null) ?: return emptyList()
        return runCatching {
            val list = JSONArray(raw)
            (0 until list.length()).mapNotNull { list.optString(it).takeIf(String::isNotEmpty) }.distinct()
        }.getOrDefault(emptyList())
    }

    /// Persists a new order for this person and team; the Clients menu writes, the Mail screens read.
    fun save(context: Context, origin: String, user: String, organization: String, team: String, ids: List<String>) {
        preferences(preferenceKey(origin, user, organization, team), context).edit().putString(storageKey, JSONArray(ids.distinct()).toString()).apply()
    }

    /// The web's `mailboxOrderId`: source and id together name one mailbox.
    private fun orderID(mailbox: JSONObject): String = "mailbox:${mailbox.text("source")}:${mailbox.id}"

    /// Saved positions reorder only known rows; new rows follow the web's default order
    /// (addresses by domain, then local part) and then their id.
    fun apply(route: PageRoute, context: Context, mailboxes: List<JSONObject>): List<JSONObject> {
        val positions = saved(route, context).withIndex().associate { (index, id) -> id to index }
        return mailboxes.sortedWith { left, right ->
            val a = positions[orderID(left)] ?: Int.MAX_VALUE
            val b = positions[orderID(right)] ?: Int.MAX_VALUE
            if (a != b) return@sortedWith a.compareTo(b)
            val byName = compareNames(address(left), address(right))
            if (byName != 0) return@sortedWith byName
            orderID(left).compareTo(orderID(right))
        }
    }

    private fun address(mailbox: JSONObject): String =
        mailbox.text("address").ifEmpty { mailbox.clientMarketingLabel() }

    /// compareClientsNames: email addresses sort by domain, then local part; names sort alphabetically.
    private fun compareNames(left: String, right: String): Int {
        fun parts(value: String): Pair<String, String> {
            val trimmed = value.trim().lowercase()
            val at = trimmed.lastIndexOf('@')
            return if (at < 0) trimmed to "" else trimmed.substring(at + 1) to trimmed.substring(0, at)
        }
        val (ld, ln) = parts(left)
        val (rd, rn) = parts(right)
        return String.CASE_INSENSITIVE_ORDER.compare(ld, rd)
            .takeIf { it != 0 } ?: String.CASE_INSENSITIVE_ORDER.compare(ln, rn)
    }
}
