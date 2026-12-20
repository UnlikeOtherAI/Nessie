package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** A private draft is only ever reopened under its original server, person,
 * organisation and team. Reads and writes are serialized across route owners. */
internal class ClientDraftStore(context: Context, scope: String) {
    // All owners use the same ordered IO dispatcher. An edit queued before a send
    // cannot subsequently replace the delivery receipt or recreate a cleared draft.
    private companion object {
        val lock = Any()
        val io = Dispatchers.IO.limitedParallelism(1)
        val edits = CoroutineScope(SupervisorJob() + io)
    }
    var editFailed by mutableStateOf(false)
        private set

    fun enqueueEdit(snapshot: JSONObject) {
        edits.launch {
            editFailed = try { save(snapshot); false } catch (_: java.io.IOException) { true }
        }
    }
    private val key = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).joinToString("") { "%02x".format(it) }
    private val file = AtomicFile(File(context.noBackupFilesDir, "client-$key.json"))

    suspend fun read(): JSONObject = withContext(io) {
        synchronized(lock) {
            try { JSONObject(file.readFully().decodeToString()) }
            catch (_: java.io.FileNotFoundException) { JSONObject() }
        }
    }

    suspend fun save(snapshot: JSONObject) = withContext(io) {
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

    suspend fun clear() = withContext(io) {
        synchronized(lock) { file.delete(); check(!file.baseFile.exists()) }
    }
}

@Composable
internal fun rememberClientDraftStore(session: PageSession, name: String): ClientDraftStore {
    val context = LocalContext.current.applicationContext
    val scope = session.route.preferenceKey(name)
    return remember(scope) { ClientDraftStore(context, scope) }
}

/** The form is unavailable until we know whether a previous write needs
 * reconciliation. Token refresh must not reset an active retry. */
@Composable
internal fun RestoredClientRequest(
    session: PageSession, store: ClientDraftStore, content: @Composable (JSONObject?) -> Unit,
) {
    var retry by remember(store) { mutableIntStateOf(0) }
    val read by produceState(Read<JSONObject>(), store, retry) {
        value = Read()
        value = try { Read(store.read(), loading = false) }
        catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { Read(loading = false, failed = true) }
    }
    when {
        read.failed -> works.nessie.ui.NessieErrorState(session.copy("Something went wrong"), onRetry = { retry++ })
        read.loading -> works.nessie.ui.NessieSpinner(label = session.copy("Loading…"))
        else -> key(store) { content(read.value?.takeIf { it.length() > 0 }) }
    }
}
