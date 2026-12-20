package works.nessie.chat

import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import java.util.UUID
import org.json.JSONObject

internal data class OutboxWrite(val revision: Int, val content: String, val idempotencyKey: String)

/** Only in memory for this signed-in generation. The reader still has to
 * fetch an authorized, editable item before looking up the draft. */
internal class OutboxEdit(revision: Int, message: JSONObject) {
    val baseRevision = mutableIntStateOf(revision)
    val original = mutableStateOf(message.toString())
    val draft = mutableStateOf(message)
    val pending = mutableStateOf<OutboxWrite?>(null)
    val note = mutableStateOf("")
    val editSession = UUID.randomUUID().toString()
}

internal object OutboxEdits {
    private var scope: String? = null
    private val edits = linkedMapOf<String, OutboxEdit>()

    @Synchronized fun enter(route: PageRoute) {
        val key = route.preferenceKey(route.generation)
        if (scope != key) edits.clear()
        scope = key
    }

    @Synchronized fun get(route: PageRoute, path: String, revision: Int, message: JSONObject): OutboxEdit {
        if (route.preferenceKey(route.generation) != scope) return OutboxEdit(revision, message)
        // Browsing through the queue must not evict an older unsaved edit or its retry key.
        edits.entries.removeAll { (_, edit) ->
            edit.pending.value == null && edit.draft.value.toString() == edit.original.value && edit.note.value.isEmpty()
        }
        return edits.getOrPut(path) { OutboxEdit(revision, message) }
    }

    @Synchronized fun forget(route: PageRoute, path: String) {
        if (scope == route.preferenceKey(route.generation)) edits.remove(path)
    }

    @Synchronized fun clear() {
        edits.clear()
        scope = null
    }
}
