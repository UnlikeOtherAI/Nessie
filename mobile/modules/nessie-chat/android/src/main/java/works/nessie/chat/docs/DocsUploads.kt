package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Files on their way into one folder, sent one at a time. A failed one stays listed with its reason. */
internal class DocsUploadQueue {
    companion object {
        private val queues = mutableMapOf<String, DocsUploadQueue>()

        /** The one queue of a folder, so its files keep going and are still listed when the person comes back. */
        fun shared(route: PageRoute, folder: String): DocsUploadQueue {
            val key = listOf(route.origin, route.user, route.organization, route.team, route.generation, folder)
            return queues.getOrPut(key.joinToString("|")) { DocsUploadQueue() }
        }
    }

    class Item(val file: DocsPickedFile, val failure: String? = null)

    val items = mutableStateListOf<Item>()

    /** How many files have arrived, so the listing knows to read itself again. */
    var arrived by mutableIntStateOf(0)
        private set

    /** What the server answered for each file that became a spreadsheet, until the person has been told. */
    val imports = mutableStateListOf<JSONObject>()
    private var sending = false

    /** Belongs to the queue, not to the page that started it. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Drops everything not already on its way. The file being sent finishes: half of it is on the server. */
    fun cancelWaiting() {
        val flying = if (sending) items.firstOrNull { it.failure == null } else null
        items.removeAll { it !== flying }
    }

    fun add(page: PageSession, spaceId: String, parentId: String?, files: List<DocsPickedFile>) {
        items.addAll(files.map { Item(it) })
        if (sending) return
        val kept = page.keep()
        if (kept == null) {
            items.indices.forEach { items[it] = Item(items[it].file, page.docs("upload.failed")) }
            return
        }
        val session = kept.session
        sending = true
        scope.launch {
            try {
                while (true) {
                    val next = items.firstOrNull { it.failure == null } ?: break
                    try {
                        if (DocsFileKind.makesSpreadsheet(next.file.name)) {
                            imports.add(DocsApi.importSpreadsheet(session, spaceId, parentId, next.file))
                        } else {
                            DocsApi.uploadFile(session, spaceId, parentId, next.file)
                        }
                        items.remove(next)
                        arrived++
                    } catch (error: CancellationException) {
                        // The sign-in or team ended: nothing of it is left to send.
                        items.clear()
                        throw error
                    } catch (error: Exception) {
                        val at = items.indexOf(next)
                        if (at >= 0) items[at] = Item(next.file, error.refusal(session.docs("upload.failed")))
                    }
                }
            } finally {
                sending = false
                kept.release()
            }
        }
    }
}

@Composable
internal fun DocsUploadSection(session: PageSession, queue: DocsUploadQueue) {
    if (queue.items.isEmpty()) return
    NessieSection(title = session.docs("upload.title")) {
        queue.items.forEach { item ->
            val failure = item.failure
            if (failure != null) {
                NessieListRow(
                    item.file.name, subtitle = failure,
                    leading = NessieRowLeading.Icon(NessieIconName.CircleAlert, NessieTone.Danger),
                    onClick = { queue.items.remove(item) },
                )
            } else {
                NessieListRow(
                    item.file.name, subtitle = session.docs("upload.waiting"),
                    leading = NessieRowLeading.Icon(NessieIconName.CloudUpload, NessieTone.Neutral),
                )
            }
        }
        if (queue.items.size > 1) {
            NessiePageMargin {
                NessieButton(session.docs("upload.cancelAll"), { queue.cancelWaiting() }, fullWidth = true)
            }
        }
    }
}
