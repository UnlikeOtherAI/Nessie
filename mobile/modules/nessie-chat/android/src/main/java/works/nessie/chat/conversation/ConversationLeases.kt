package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import java.text.SimpleDateFormat
import java.util.Date
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The longest a shown expiry is trusted: the window moves with every command, and nothing says so. */
private const val LEASE_RECHECK_MILLIS = 5 * 60_000L

/**
 * The person's own leases in this conversation: that an agent can still reach their computer's local apps, and
 * End. A composer shows only what its own messages would carry ([root] is the reply panel's root, else empty);
 * the run sheet shows [everything] held in the thread.
 */
@Composable
internal fun ConversationLeases(
    session: PageSession, thread: String, root: String, agents: List<JSONObject>, revision: Int,
    everything: Boolean = false,
) {
    if (thread.isEmpty()) return
    val copy = session.copy
    val actions = rememberActions()
    var failed by remember(thread) { mutableStateOf("") }
    val read = readPage(Triple("leases", thread, revision), actions.version) {
        session.page(conversationQuery("/api/v1/executors/executor-leases", "threadId" to thread)).rows("data")
    }
    val held = read.value.orEmpty()
    LaunchedEffect(held) {
        val soonest = held.mapNotNull { parseTime(it.text("expiresAt"))?.time }.minOrNull() ?: return@LaunchedEffect
        delay((soonest - System.currentTimeMillis() + 1_000).coerceIn(1_000, LEASE_RECHECK_MILLIS))
        actions.refresh()
    }
    val leases = if (everything) held
    else held.filter { it.optBoolean("wholeThread") || root.isNotEmpty() && it.text("rootMessageId") == root }
    val several = leases.map { it.text("agentId") }.distinct().size > 1
    leases.forEach { lease ->
        val executor = lease.text("executorLabel")
        val until = parseTime(lease.text("expiresAt"))?.let { leaseClock(copy, it) }.orEmpty()
        val agent = agents.firstOrNull { it.id == lease.text("agentId") }?.conversationLabel()
        val line = if (everything) copy("lease.description", agent ?: copy("lease.agent"), executor, until)
        else listOfNotNull(agent.takeIf { several }, executor, copy("lease.localApps"), copy("lease.until", until))
            .joinToString(" · ")
        Row(
            if (everything) Modifier.padding(horizontal = NessieSpace.s16) else Modifier,
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieText(line, Modifier.weight(1f), role = NessieTextRole.Footnote)
            NessieButton(copy("lease.end"), {
                failed = ""
                actions.submit(lease.id, "") {
                    try {
                        session.post("/api/v1/executors/executor-leases/${segment(lease.id)}/end", JSONObject())
                    } catch (error: PageFailure) {
                        failed = lease.id
                        throw error
                    }
                    actions.refresh()
                }
            }, Modifier.semantics { contentDescription = copy("lease.endOnComputer", executor) },
                size = NessieButtonSize.Compact, enabled = actions.busy == null)
        }
        if (failed == lease.id) NessieErrorState(copy("lease.endFailed"), layout = NessieStateLayout.Inline)
    }
}

private fun leaseClock(copy: PageCopy, date: Date): String =
    SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(copy.locale, "Hm"), copy.locale)
        .format(date)
