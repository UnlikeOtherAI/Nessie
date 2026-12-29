package works.nessie.chat

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** An alert can open another page immediately. Its read belongs to the alert, independently of other actions. */
internal class AlertReadMarks {
    private enum class State { Sending, Read, Failed }
    private val states = mutableStateMapOf<String, State>()

    fun unread(alert: JSONObject) = alert.isNull("readAt") && states[alert.id] != State.Read
    fun failed(id: String) = states[id] == State.Failed

    fun confirmAll(rows: List<JSONObject>) {
        for (row in rows) states[row.id] = State.Read
    }

    fun submit(scope: CoroutineScope, id: String, write: suspend () -> Unit, refresh: () -> Unit) {
        if (!scope.isActive || id.isEmpty() || states[id] == State.Sending || states[id] == State.Read) return
        states[id] = State.Sending
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            // Acquire the kept page before navigation. Its grant still ends on team change or sign-out.
            try {
                withContext(NonCancellable) { write() }
            } catch (cancelled: CancellationException) {
                if (states[id] == State.Sending) states.remove(id)
                throw cancelled
            } catch (_: Exception) {
                if (states[id] == State.Sending) states[id] = State.Failed
                return@launch
            }
            if (states[id] == State.Sending) {
                states[id] = State.Read
                if (isActive) refresh()
            }
        }
    }
}
