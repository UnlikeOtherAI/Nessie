package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun AndroidDestination(session: PageSession) {
    when (val path = session.uri.path?.trimEnd('/')) {
        "/alerts" -> AlertsPage(session)
        "/threads", "/channels/inbox/threads" -> ThreadsPage(session)
        "/comms/tasks" -> TasksPage(session)
        else -> when {
            path?.startsWith("/comms/tasks/") == true -> TaskDetailPage(session)
            path == "/unread-messages" || path?.startsWith("/channels/inbox/") == true -> UnreadPage(session)
            else -> PageButton(session.copy("Open in web")) { session.emit("present-web") }
        }
    }
}

/** Shared by a list and its action buttons. Failed writes are never automatically replayed. */
internal class PageActions(private val scope: CoroutineScope) {
    var busy by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var version by mutableIntStateOf(0)
        private set

    fun refresh() { version++ }
    fun submit(id: String, failure: String, run: suspend () -> Unit) {
        if (busy != null) return
        busy = id
        error = null
        scope.launch {
            try { run() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { error = failure }
            finally { busy = null }
        }
    }
}

@Composable
internal fun rememberActions(): PageActions {
    val scope = rememberCoroutineScope()
    return remember(scope) { PageActions(scope) }
}

internal data class Read<T>(val value: T? = null, val loading: Boolean = true, val failed: Boolean = false)
internal val LocalGrantRevision = compositionLocalOf { 0 }

@Composable
internal fun <T> readPage(key: Any, version: Int, load: suspend () -> T): Read<T> {
    var state by remember(key) { mutableStateOf(Read<T>()) }
    LaunchedEffect(key, version, LocalGrantRevision.current) {
        state = state.copy(loading = true, failed = false)
        state = try { Read(value = load(), loading = false) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { state.copy(loading = false, failed = true) }
    }
    return state
}

@Composable
internal fun ChannelsLaunch(copy: PageCopy, open: (String) -> Unit) {
    var selected by remember { mutableStateOf<String?>(null) }
    val shortcuts = listOf(
        "Unread messages" to "/unread-messages", "Threads" to "/threads", "Alerts" to "/alerts",
        "Channels" to "/channels", "tasks.title" to "/comms/tasks",
    )
    NessieScope(NessieScopeKind.Navigation) {
        Column(Modifier.fillMaxSize().background(LocalNessiePalette.current.surface)) {
            NessieTopBar(title = copy("Channels"))
            shortcuts.forEach { (name, path) ->
                NessieListRow(title = copy(name), isSelected = path == selected,
                    meta = if (path == selected) copy("Loading…") else null,
                    accessory = NessieRowAccessory.Chevron, onClick = { selected = path; open(path) })
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PageList(
    session: PageSession,
    title: String,
    actions: PageActions,
    read: Read<*>,
    failure: String,
    controls: @Composable () -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    val t = session.copy
    Column(Modifier.fillMaxSize().background(LocalNessiePalette.current.surface)) {
        NessieTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
        controls()
        PullToRefreshBox(isRefreshing = read.loading && read.value != null, onRefresh = actions::refresh) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = NessieSpace.s24)) {
                if (read.failed) item {
                    NessieListRow(title = failure, subtitle = t("Try again"), onClick = actions::refresh)
                }
                if (read.loading && read.value == null) item { PageNote(t("Loading…")) }
                actions.error?.let { item { PageNote(it) } }
                content()
                item {
                    PageButton(t("Open in web")) { session.emit("present-web") }
                }
            }
        }
    }
}

@Composable
internal fun PageNote(text: String) {
    NessieText(text, modifier = Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8))
}

@Composable
internal fun PageButton(title: String, enabled: Boolean = true, onClick: () -> Unit) {
    NessieButton(title = title, onClick = onClick, enabled = enabled,
        modifier = Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s4))
}

internal data class Feed(val items: List<JSONObject>, val next: String?, val count: Int)

internal class FeedState {
    var page by mutableStateOf(Feed(emptyList(), null, 0))
    var cursor by mutableStateOf<String?>(null)
}

@Composable
internal fun pagedFeed(filter: Boolean, actions: PageActions, load: suspend (String?) -> Feed): Pair<Read<Feed>, FeedState> {
    val state = remember(filter, actions.version) { FeedState() }
    val cursor = state.cursor
    val read = readPage(filter to cursor, actions.version) {
        val result = load(cursor)
        val items = if (cursor == null) result.items else state.page.items + result.items
        result.copy(items = items.distinctBy { it.id.ifEmpty { it.text("rootMessageId").ifEmpty { it.text("threadId") } } })
            .also { state.page = it }
    }
    return read to state
}
