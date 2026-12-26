package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Store only the random request ID at the digest of the scoped command. A user retry
 * reuses the same ID until the server acknowledges it. Never replay writes on resume. */
internal class FinanceOperation(context: Context, private val route: PageRoute) {
    private val people = PersonStore.files(context)
    private val pending = PersonStore.preferences(context, PersonPreferences.FinancePending)
    /** `team` is the key of an earlier version. The first change writes both sets under the new one. */
    private class Reminders(val team: String, val scope: String)

    private fun digest(input: JSONArray) = PersonFiles.digest(input.toString())

    // A reminder is looked up in the books of the business it was sent for.
    private fun reminders(business: String?): Reminders {
        val team = digest(JSONArray(listOfNotNull(
            route.origin, route.organization, route.team, route.user, business)))
        return Reminders(team, PersonStore.key(route, team))
    }

    // Reminders saved before the default business was named carry none, and were sent to the default.
    private fun reminderSets(business: String?) = listOfNotNull(reminders(business),
        if (business != null && business == FinanceBusiness.teamDefault(route)) reminders(null) else null)

    private fun keys(set: Reminders) = (pending.getStringSet(set.scope, emptySet()).orEmpty() +
        pending.getStringSet(set.team, emptySet()).orEmpty()).filter(::financeId)

    fun outstanding() = reminderSets(route.financeBusiness()).flatMap(::keys).distinct().sorted()

    suspend fun mark(key: String, unresolved: Boolean, business: String? = route.financeBusiness()) =
        withContext(Dispatchers.IO) {
            lock.withLock {
                val editor = pending.edit()
                reminderSets(business).forEachIndexed { index, set ->
                    val keys = keys(set).toMutableSet()
                    if (!unresolved) keys.remove(key) else if (index == 0) keys.add(key)
                    editor.remove(set.team)
                    if (keys.isEmpty()) editor.remove(set.scope) else editor.putStringSet(set.scope, keys)
                }
                check(editor.commit())
            }
        }

    suspend fun submit(
        session: PageSession, path: String, command: JSONObject, current: () -> Boolean,
        reserved: (String) -> Unit = {}, accept: (JSONObject) -> Boolean,
    ): JSONObject {
        val business = route.financeBusiness()
        val address = financeBookPath(path, business)
        val file = withContext(Dispatchers.Default) {
            val input = JSONArray(listOf(route.origin, route.organization, route.team, route.user, path, command))
            if (business != null && address != path) input.put(business)
            AtomicFile(people.item(digest(input), PersonShelf.FinanceOperations, route.user))
        }
        val (key, fresh) = withContext(Dispatchers.IO) {
            lock.withLock {
                people.open(file.baseFile, route.user)
                if (file.baseFile.exists()) {
                    file.readFully().decodeToString().also { require(financeId(it)) } to false
                } else {
                    val key = UUID.randomUUID().toString()
                    val stream = file.startWrite()
                    try {
                        stream.write(key.toByteArray())
                        file.finishWrite(stream)
                    } catch (error: Exception) {
                        file.failWrite(stream)
                        throw error
                    }
                    check(file.readFully().decodeToString() == key)
                    key to true
                }
            }
        }
        check(current())
        val recoverable = path == "cash" || path.startsWith("cash/") || path.startsWith("payables")
        if (recoverable) mark(key, true, business)
        check(current())
        reserved(key)
        val data = try {
            session.post("$FINANCE_API/$address", JSONObject().put("key", key).put("command", command))
        } catch (error: PageFailure) {
            val status = error.code.removePrefix("HTTP_").toIntOrNull() ?: 0
            if (fresh && recoverable && status in 400..499 && status != 408 && status != 429) mark(key, false, business)
            throw error
        }
        check(data.text("key") == key && accept(data))
        if (recoverable) mark(key, false, business)
        withContext(Dispatchers.IO) {
            lock.withLock {
                if (file.baseFile.exists() && file.readFully().decodeToString() == key) file.delete()
            }
        }
        return data
    }

    private companion object { val lock = Mutex() }
}
