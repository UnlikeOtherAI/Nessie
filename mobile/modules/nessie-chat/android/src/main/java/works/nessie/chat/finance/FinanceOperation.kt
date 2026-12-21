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

    suspend fun submit(
        session: PageSession, path: String, command: JSONObject, current: () -> Boolean,
        accept: (JSONObject) -> Boolean,
    ): JSONObject {
        val file = withContext(Dispatchers.Default) {
            val input = JSONArray(listOf(route.origin, route.organization, route.team, route.user, path, command))
            val digest = MessageDigest.getInstance("SHA-256").digest(input.toString().toByteArray())
            AtomicFile(File(directory, digest.joinToString("") { "%02x".format(it) }))
        }
        val key = withContext(Dispatchers.IO) {
            lock.withLock {
                check(directory.isDirectory || directory.mkdirs())
                if (file.baseFile.exists()) {
                    file.readFully().decodeToString().also { require(financeId(it)) }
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
                    key
                }
            }
        }
        check(current())
        val data = session.post("$FINANCE_API/$path", JSONObject().put("key", key).put("command", command))
        check(data.text("key") == key && accept(data))
        withContext(Dispatchers.IO) {
            lock.withLock {
                if (file.baseFile.exists() && file.readFully().decodeToString() == key) file.delete()
            }
        }
        return data
    }

    private companion object { val lock = Mutex() }
}
