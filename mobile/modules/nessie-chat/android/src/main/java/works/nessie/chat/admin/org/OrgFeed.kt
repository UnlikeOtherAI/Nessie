package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The rows of one page, and where the next one starts; empty at the end. */
internal class OrgFeedPage(val rows: List<JSONObject>, val next: String)

/**
 * Rows the server hands out page by page, newest first. [path] is the first page; the next ones add `cursor=`.
 * A row sent twice shows once, as it was last sent; [id] says what it is known by.
 */
@Composable
internal fun OrgFeed(
    session: AdminSession,
    path: String,
    failure: String,
    id: String,
    more: String,
    page: (JSONObject) -> OrgFeedPage,
    refusal: (Throwable) -> String? = { null },
    content: @Composable (List<JSONObject>) -> Unit,
) = key(path) {
    var rows by remember { mutableStateOf<List<JSONObject>?>(null) }
    var next by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val older = rememberOrgAction()
    LaunchedEffect(attempt, LocalGrantRevision.current) {
        problem = null
        try {
            val answer = page(session.envelope(path))
            rows = answer.rows
            next = answer.next
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = refusal(error) ?: failure
        }
    }
    val shown = rows
    problem?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { attempt++ }) }
    if (shown == null) {
        if (problem == null) NessieSpinner()
    } else {
        content(shown)
        if (next.isNotEmpty()) NessieLoadMore(when {
            older.busy -> NessiePagingState.Loading
            older.error != null -> NessiePagingState.Failed(failure)
            else -> NessiePagingState.More
        }, {
            older.run("older", { failure }) {
                val answer = page(session.envelope(path + (if ('?' in path) "&" else "?") +
                    "cursor=" + adminQuery(next)))
                val sent = answer.rows.map { it.text(id) }.toSet()
                rows = rows.orEmpty().filter { it.text(id) !in sent } + answer.rows
                next = answer.next
            }
        }, title = more)
    }
}
