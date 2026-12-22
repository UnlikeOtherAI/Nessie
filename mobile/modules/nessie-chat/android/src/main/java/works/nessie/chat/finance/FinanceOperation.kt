package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/** Store only the random request ID at the digest of the scoped command. A user retry
 * reuses the same ID until the server acknowledges it. Never replay writes on resume. */
internal class FinanceOperation(context: Context, private val route: PageRoute) {
    private val directory = File(context.noBackupFilesDir, "finance-operations")

    private val pending = context.getSharedPreferences("finance-pending", Context.MODE_PRIVATE)
    private val scope = digest(JSONArray(listOf(route.origin, route.organization, route.team, route.user)))

    private fun digest(input: JSONArray) = MessageDigest.getInstance("SHA-256")
        .digest(input.toString().toByteArray()).joinToString("") { "%02x".format(it) }

    fun outstanding() = pending.getStringSet(scope, emptySet()).orEmpty().filter(::financeId).sorted()

    suspend fun mark(key: String, unresolved: Boolean) = withContext(Dispatchers.IO) {
        lock.withLock {
            val keys = outstanding().toMutableSet()
            if (unresolved) keys.add(key) else keys.remove(key)
            val editor = pending.edit()
            if (keys.isEmpty()) editor.remove(scope) else editor.putStringSet(scope, keys)
            check(editor.commit())
        }
    }

    suspend fun submit(
        session: PageSession, path: String, command: JSONObject, current: () -> Boolean,
        reserved: (String) -> Unit = {}, accept: (JSONObject) -> Boolean,
    ): JSONObject {
        val file = withContext(Dispatchers.Default) {
            val input = JSONArray(listOf(route.origin, route.organization, route.team, route.user, path, command))
            AtomicFile(File(directory, digest(input)))
        }
        val (key, fresh) = withContext(Dispatchers.IO) {
            lock.withLock {
                check(directory.isDirectory || directory.mkdirs())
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
        if (recoverable) mark(key, true)
        check(current())
        reserved(key)
        val data = try {
            session.post("$FINANCE_API/$path", JSONObject().put("key", key).put("command", command))
        } catch (error: PageFailure) {
            val status = error.code.removePrefix("HTTP_").toIntOrNull() ?: 0
            if (fresh && recoverable && status in 400..499 && status != 408 && status != 429) mark(key, false)
            throw error
        }
        check(data.text("key") == key && accept(data))
        if (recoverable) mark(key, false)
        withContext(Dispatchers.IO) {
            lock.withLock {
                if (file.baseFile.exists() && file.readFully().decodeToString() == key) file.delete()
            }
        }
        return data
    }

    private companion object { val lock = Mutex() }
}
