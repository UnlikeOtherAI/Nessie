package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** A private draft is only ever reopened under its original server, person,
 * organisation and team. Reads and writes are serialized across route owners. */
internal class ClientDraftStore(context: Context, scope: String) {
    private companion object { val lock = Any() }
    private val key = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).joinToString("") { "%02x".format(it) }
    private val file = AtomicFile(File(context.noBackupFilesDir, "client-$key.json"))

    suspend fun read(): JSONObject = withContext(Dispatchers.IO) {
        synchronized(lock) {
            try { JSONObject(file.readFully().decodeToString()) }
            catch (_: java.io.FileNotFoundException) { JSONObject() }
        }
    }

    suspend fun save(snapshot: JSONObject) = withContext(Dispatchers.IO) {
        synchronized(lock) {
            val stream = file.startWrite()
            try {
                stream.write(snapshot.toString().toByteArray())
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
        }
    }

    suspend fun clear() = withContext(Dispatchers.IO) {
        synchronized(lock) { file.delete(); check(!file.baseFile.exists()) }
    }
}

@Composable
internal fun rememberClientDraftStore(session: PageSession, name: String): ClientDraftStore {
    val context = LocalContext.current.applicationContext
    val scope = session.route.preferenceKey(name)
    return remember(scope) { ClientDraftStore(context, scope) }
}
