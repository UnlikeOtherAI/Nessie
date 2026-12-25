package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.*

private const val REST_MILLIS = 800L

/** Saves a form as it changes: a moment after typing rests, at once for a choice, one write at a time. */
internal class AdvancedAutosave {
    private class Write(val refused: (Exception) -> Unit, val work: suspend () -> Unit)

    /** Outlives the form, so what was typed last is still written when the form closes. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var waiting: Write? = null
    private var failed: Write? = null
    private var timer: Job? = null
    private var writing = false
    var state by mutableStateOf(NessieSaveState.Idle)
        private set
    var refusal by mutableStateOf<String?>(null)

    fun save(now: Boolean, refused: (Exception) -> Unit = {}, work: suspend () -> Unit) {
        waiting = Write(refused, work)
        refusal = null
        timer?.cancel()
        timer = null
        if (now) return flush()
        timer = scope.launch {
            delay(REST_MILLIS)
            timer = null
            flush()
        }
    }

    /** Writes what waits. Called when the form closes, so nothing typed is lost. */
    fun flush() {
        timer?.cancel()
        timer = null
        val write = waiting
        if (writing || write == null) return
        waiting = null
        writing = true
        state = NessieSaveState.Saving
        scope.launch {
            try {
                write.work()
                failed = null
                state = NessieSaveState.Saved
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                failed = write
                state = NessieSaveState.Failed
                if (waiting == null) write.refused(error)
            } finally {
                writing = false
            }
            if (waiting != null && timer == null) flush()
        }
    }

    fun retry() {
        if (waiting != null) return
        waiting = failed ?: return
        refusal = null
        flush()
    }

    /** Lets go of what waits, for a form that starts over. */
    fun forget() {
        timer?.cancel()
        timer = null
        waiting = null
        failed = null
        refusal = null
        state = NessieSaveState.Idle
    }
}

/** Autosave of one form. What waits is written when the form leaves the screen. */
@Composable
internal fun rememberAdvancedAutosave(key: Any = Unit): AdvancedAutosave {
    val autosave = remember(key) { AdvancedAutosave() }
    DisposableEffect(autosave) { onDispose { autosave.flush() } }
    return autosave
}

/** The one line under a form that saves itself, with the refusal in words. */
@Composable
internal fun AdvancedSaveLine(autosave: AdvancedAutosave) {
    autosave.refusal?.let { AdvancedNotice(it, tone = NessieTone.Danger) }
    if (autosave.state != NessieSaveState.Idle) NessiePageMargin {
        NessieSaveStatus(autosave.state, onRetry = autosave::retry)
    }
}
