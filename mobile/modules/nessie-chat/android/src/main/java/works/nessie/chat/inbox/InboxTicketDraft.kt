package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** The most the server takes of what a draft should focus on. */
private const val TICKET_INSTRUCTION_LIMIT = 500

/** The AI's draft of one ticket, while it is written. The person may stop waiting and write the ticket themselves. */
internal class InboxTicketDraft(private val scope: CoroutineScope) {
    private var job by mutableStateOf<Job?>(null)
    val running get() = job != null

    /** What the next draft should focus on. */
    var instruction by mutableStateOf("")

    /** A draft starts by itself only once, because it spends credits. */
    var asked by mutableStateOf(false)
        private set
    var failure by mutableStateOf<String?>(null)
        private set

    fun ask(session: PageSession, path: String, input: JSONObject, arrived: (JSONObject) -> Unit) {
        if (running) return
        asked = true
        failure = null
        job = scope.launch {
            val own = coroutineContext[Job]
            try {
                val result = session.post(path, input)
                ensureActive()
                arrived(result)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (job === own) failure = session.inbox("tickets." + draftFailure(error))
            } finally {
                if (job === own) job = null
            }
        }
    }

    /** The late answer is dropped, so it never replaces what the person types meanwhile. */
    fun stop() {
        val left = job
        job = null
        left?.cancel()
    }

    private fun draftFailure(error: Exception): String = when {
        error !is PageFailure -> "draftFailed"
        error.detail?.text("code") == "TICKET_DRAFT_MODEL_UNAVAILABLE" -> "modelUnavailable"
        error.code == "HTTP_402" -> "noCredits"
        else -> "draftFailed"
    }
}

/** What the draft should focus on, and asking for one. Replacing the person's own words is confirmed first. */
@Composable
internal fun InboxTicketDraftControls(
    session: PageSession, draft: InboxTicketDraft, language: String?, empty: Boolean, ready: Boolean,
    request: (String) -> Unit,
) {
    var replacing by remember(draft) { mutableStateOf(false) }
    draft.failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (!language.isNullOrEmpty()) {
        PageNote(session.inbox("tickets.writtenIn", "language" to session.languageName(language)))
    }
    NessieTextArea(draft.instruction, { draft.instruction = it.take(TICKET_INSTRUCTION_LIMIT) },
        session.inbox("tickets.instructionLabel"))
    PageButton(session.inbox(if (language == null) "tickets.draftWithAi" else "tickets.draftAgain"), ready) {
        if (empty) request(draft.instruction.trim()) else replacing = true
    }
    NessieConfirm(
        replacing, session.inbox("tickets.replaceTitle"), session.inbox("tickets.replace"),
        session.inbox("tickets.cancel"), onConfirm = { request(draft.instruction.trim()) },
        onDismiss = { replacing = false }, message = session.inbox("tickets.replaceBody"), destructive = false,
    )
}

@Composable
internal fun InboxTicketDrafting(session: PageSession, draft: InboxTicketDraft) {
    NessieSpinner(label = session.inbox("tickets.drafting"))
    PageButton(session.inbox("tickets.writeMyself"), onClick = draft::stop)
}
