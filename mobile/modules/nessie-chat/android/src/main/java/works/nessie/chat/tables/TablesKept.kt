package works.nessie.chat

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// Reads of the tables and dashboards screens against the device's read cache.

/** Whether a read failed because the person may no longer see this, or it is gone. What is on
 * screen is then cleared; any other failure keeps it. */
internal val Exception.readWithdrawn: Boolean
    get() = this is PageFailure && code in setOf("HTTP_403", "HTTP_404", "HTTP_410")

/** What the device kept of an earlier read, or null when there is nothing; the live read follows. */
internal suspend fun <T> PageSession.keptRead(read: suspend () -> T): T? = try {
    withContext(Dispatchers.IO + PageReadMode(cacheOnly = true)) { read() }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.d("NessieReads", "Nothing kept for this read", error)
    null
}

/** Makes the next reads ask the server, for a pull or a retry moments after the last read. */
internal fun PageSession.readAfresh() {
    PageReadCache.noteMutation(route.generation)
    NativeReadCache.shared.noteMutation(route.generation)
}
