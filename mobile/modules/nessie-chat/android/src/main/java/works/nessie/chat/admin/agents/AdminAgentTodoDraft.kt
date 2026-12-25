package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** What an editor of to-dos is open for, and the to-do or template it starts from. */
internal sealed class AdminAgentTodoMode(val source: JSONObject?) {
    data object New : AdminAgentTodoMode(null)
    class Make(todo: JSONObject) : AdminAgentTodoMode(todo)
    class Edit(template: JSONObject) : AdminAgentTodoMode(template)
    class Copy(template: JSONObject) : AdminAgentTodoMode(template)
}

internal data class AdminAgentTodoStep(
    val id: Int, val key: String = "", val title: String = "", val words: String = "",
) {
    val body: Map<String, String>
        get() {
            val written = mapOf("title" to title, "instructions" to words)
            return if (key.isEmpty()) written else written + ("key" to key)
        }
}

/**
 * The words of a to-do or a template while somebody writes them.
 * A saved template keeps itself as it changes; anything new waits for its button.
 */
internal class AdminAgentTodoDraft(
    private val session: AdminSession, agentId: String, val mode: AdminAgentTodoMode,
    /** Called when a template has been kept, so what is behind the editor reads it again. */
    private val kept: () -> Unit,
) {
    enum class Saving { Idle, Saving, Saved, Failed }

    private val path = AdminAgentPath.agent(agentId, "/todo-templates") +
        if (mode is AdminAgentTodoMode.Edit) "/" + segment(mode.source?.id.orEmpty()) else ""

    /** Outlives the editor, so closing it still sends what was typed last. */
    private val scope = MainScope()
    val editing: Boolean = mode is AdminAgentTodoMode.Edit
    var name by mutableStateOf("")
        private set
    var about by mutableStateOf("")
        private set
    var steps by mutableStateOf<List<AdminAgentTodoStep>>(emptyList())
        private set
    var saving by mutableStateOf(Saving.Idle)
        private set
    var conflict by mutableStateOf(false)
        private set
    private var version = 0
    private var next = 0
    private var waiting: Job? = null
    private var unsaved = false
    private var sending = false

    init {
        val source = mode.source
        if (source == null) steps = listOf(AdminAgentTodoStep(next++)) else fill(source)
    }

    val isValid: Boolean
        get() = name.isNotBlank() && steps.isNotEmpty() &&
            steps.all { it.title.isNotBlank() && it.words.isNotBlank() }

    /** What a template is written as. */
    val template: Map<String, Any?>
        get() = mapOf(
            "name" to name.trim(), "description" to about.trim().ifEmpty { null }, "steps" to steps.map { it.body },
        )

    /** What a to-do is written as. One that changes nothing in its template says only which template it is. */
    fun todo(visibility: String): Map<String, Any?> {
        val written = mapOf("title" to name.trim(), "steps" to steps.map { it.body })
        val source = (mode as? AdminAgentTodoMode.Copy)?.source ?: return written + ("visibility" to visibility)
        val shown = if (source.text("visibility") == "private") "private" else visibility
        val original = source.rows("steps").map { it.text("title") to it.text("instructions") }
        val same = name.trim() == source.text("name") && steps.map { it.title to it.words } == original
        if (same) return mapOf("templateId" to source.id, "visibility" to shown)
        return written + ("visibility" to shown)
    }

    fun rename(words: String) {
        if (words == name) return
        name = words
        changed(typed = true)
    }

    fun describe(words: String) {
        if (words == about) return
        about = words
        changed(typed = true)
    }

    fun rewrite(id: Int, change: (AdminAgentTodoStep) -> AdminAgentTodoStep) {
        val written = steps.map { if (it.id == id) change(it) else it }
        if (written == steps) return
        steps = written
        changed(typed = true)
    }

    fun add() {
        steps = steps + AdminAgentTodoStep(next++)
        changed(typed = false)
    }

    fun remove(step: AdminAgentTodoStep) {
        steps = steps.filterNot { it.id == step.id }
        changed(typed = false)
    }

    fun move(step: AdminAgentTodoStep, offset: Int) {
        val place = steps.indexOfFirst { it.id == step.id }
        val target = place + offset
        if (place < 0 || target !in steps.indices) return
        steps = steps.toMutableList().apply { add(target, removeAt(place)) }
        changed(typed = false)
    }

    private fun fill(source: JSONObject) {
        name = source.text("name").ifEmpty { source.text("title") }
        about = if (editing) source.text("description") else ""
        steps = source.rows("steps").map {
            AdminAgentTodoStep(next++, it.text("key"), it.text("title"), it.text("instructions"))
        }
        version = source.agentWhole("version")
    }

    private fun changed(typed: Boolean) {
        if (!editing) return
        conflict = false
        unsaved = true
        waiting?.cancel()
        waiting = scope.launch {
            if (typed) delay(REST)
            // A save under way takes these words along, so a later key press must not stop it.
            scope.launch { save() }
        }
    }

    /** Sends what is still waiting, for leaving the editor and for trying again. */
    fun flush() {
        if (!editing || !unsaved) return
        waiting?.cancel()
        scope.launch { save() }
    }

    private suspend fun save() {
        if (sending) return
        sending = true
        try {
            while (unsaved && isValid) {
                unsaved = false
                saving = Saving.Saving
                val body = agentBody(*template.toList().toTypedArray(), "version" to version)
                version = session.put(path, body).agentWhole("version")
                saving = Saving.Saved
                kept()
            }
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            refused()
        } finally {
            sending = false
        }
    }

    /** Somebody else's newer words replace these. Anything else can be tried again. */
    private suspend fun refused() {
        val current = try {
            session.get(path)
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            null
        }
        if (current != null && current.agentWhole("version") > version) {
            fill(current)
            conflict = true
            unsaved = false
            saving = Saving.Idle
        } else {
            unsaved = true
            saving = Saving.Failed
        }
    }

    private companion object {
        const val REST = 800L
    }
}
