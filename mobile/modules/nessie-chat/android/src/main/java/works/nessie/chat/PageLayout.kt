package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

@Composable
internal fun AndroidDestination(session: PageSession) {
    val palette = LocalPagePalette.current
    val missing = palette["missingTitle"].orEmpty()
    if (missing.isNotEmpty()) {
        MissingPage(missing, palette["missingMessage"].orEmpty()) { session.emit("back") }
        return
    }
    val wrongTeam = listOf("team", "teamId").any { key ->
        session.uri.getQueryParameters(key).any { it.isNotEmpty() && it != session.route.team }
    }
    if (wrongTeam) {
        NessieScreen(topBar = {
            NessieTopBar(session.copy("Switch team"), leading = NessieBarLeading.Back { session.emit("back") })
        }) { PageButton(session.copy("Switch team")) { session.emit("team-picker") } }
        return
    }
    // Calls ring over whatever page is on screen.
    IncomingCallHost(session)
    val channelsWidth = palette["channelsWidth"]?.toFloatOrNull() ?: 0f
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val available = maxWidth.value
        Row(Modifier.fillMaxSize()) {
            if (available >= 720f && channelsWidth > 0f) {
                val context = LocalContext.current
                val preferences = remember { PersonStore.preferences(context, PersonPreferences.Menu) }
                val min = kotlin.math.ceil(28000f / available).toInt().coerceIn(20, 40)
                val initial = (100 * channelsWidth / available).toInt().coerceIn(min, 40)
                var fraction by remember { mutableIntStateOf(preferences.getInt("sidebar-percent", initial)) }
                val percent = fraction.coerceIn(min, 40)
                fun resize(value: Int) {
                    fraction = value
                    preferences.edit().putInt("sidebar-percent", value).apply()
                }
                Box(Modifier.fillMaxWidth(percent / 100f)) {
                    WithHistory({ session.emit("history", it) }, "sidebarHistory") {
                        // Help and the assistant speak about the page, so the list beside it does not offer them.
                        CompositionLocalProvider(LocalAssistantPage provides null) {
                            ChannelsPage(session, percent, min, ::resize)
                        }
                    }
                }
            }
            Box(Modifier.weight(1f)) { PageContent(session) }
        }
    }
}

/** The app core knows no screen for this address (mobile/src/core/navigation/presenter.ts). */
@Composable
private fun MissingPage(title: String, message: String, back: () -> Unit) {
    NessieScreen(topBar = { NessieTopBar("", leading = NessieBarLeading.Back(back)) }) {
        NessieEmptyState(title, message = message, icon = NessieIconName.Search)
    }
}

@Composable
private fun PageContent(session: PageSession) {
    val parts = session.uri.pathSegments
    val root = parts.firstOrNull()
    val area = parts.getOrNull(1)
    val child = parts.getOrNull(2)
    // The app core admits only addresses of the shared registry (`packages/screen-bar`).
    when {
        root == "account-menu" -> AccountPage(session)
        root == "required-apps" -> RequiredAppsSheet(session)
        root == "billing-hold" -> BillingHoldPage(session)
        root == "alerts" -> AlertsPage(session)
        session.route.isAdminPage -> AdminPage(session)
        root == "dev" -> DevPage(session)
        // The project list stands beside this screen, so the screen itself is the directory.
        session.uri.path == "/projects" && LocalPagePalette.current["besideList"] == "true" ->
            ProjectsDirectoryPage(session)
        root == "projects" -> ProjectsPage(session)
        root == "family" -> FamilyPage(session)
        root == "knowledge-base" || root == "documents" -> KnowledgeBaseNativePage(session)
        root == "search" -> GlobalSearchNativePage(session)
        root == "news" -> NewsNativePage(session)
        root == "feedback" -> FeedbackNativePage(session)
        root == "browser-window" -> BrowserWindowPage(session, area.orEmpty())
        root == "finance" || session.uri.path == "/admin/finance" -> FinancePage(session)
        root == "calendar" -> CalendarSection(session)
        root == "mail" -> MailPage(session)
        root == "threads" -> ThreadsPage(session)
        root == "unread-messages" -> UnreadPage(session)
        root == "channels" && area == null -> ChannelsPage(session)
        root == "channels" && area == "new" -> CreationPage(session)
        root == "channels" && area == "inbox" -> when (child) {
            "threads" -> ThreadsPage(session)
            "unread", "direct", "shared", "projects" -> UnreadPage(session)
            else -> MailPage(session)
        }
        root == "channels" && child == "threads" && parts.size == 6 && parts[4] == "dashboards" ->
            DashboardPage(session, parts[5])
        root == "channels" -> {
            ConversationPage(session)
            ConversationRepositorySetup(session)
        }
        root == "compose" && area in listOf("project", "ticket", "channel", "website") -> CreationPage(session)
        root == "compose" && area in listOf("clients-contacts", "clients-list") -> ContactsPage(session)
        root == "compose" && area == "clients-intro" -> ClientSettingsPage(session)
        root == "compose" && area == "clients-channel" -> AccountsPage(session)
        root == "comms" && area == "accounts" -> AccountsPage(session)
        root == "comms" && (area == "contact-forms" || area == "newsletter" && child == "forms") -> FormsPage(session)
        root == "comms" && area == "newsletter" -> NewsletterPage(session)
        root == "comms" && area in listOf("outreach", "outbox") -> OutreachPage(session)
        root == "comms" && area == "tasks" -> if (child == null) TasksPage(session) else TaskDetailPage(session)
        root == "comms" && area == "dashboard" -> ClientWorkPage(session)
        root == "comms" && area in listOf("inbox", "conversations") -> ClientInboxPage(session)
        root == "comms" && area == "customers" && parts.size <= 3 -> ContactsPage(session)
        root == "comms" && area in listOf("objects", "records", "customers", "locations", "businesses") -> RecordsPage(session)
        root == "comms" && area in listOf("crm-settings", "profile-model", "fields", "sales-lifecycle",
            "saved-replies", "email-tracking", "translation-settings") -> ClientSettingsPage(session)
        else -> LaunchedEffect(session.route.owner) { session.emit("open-or-missing") }
    }
}

/** All NessieDateField users follow the selected language, including the spoken time controls. */
@Composable
internal fun LocalDateTimeRow(
    copy: PageCopy, label: String, value: Date, update: (Date) -> Unit,
    mode: NessieDateMode = NessieDateMode.Date, min: Date? = null, max: Date? = null,
) {
    val firstDay = remember(copy.locale) { Calendar.getInstance(copy.locale).firstDayOfWeek - Calendar.SUNDAY }
    NessieDateField(label, value, update, mode = mode, min = min, max = max, locale = copy.locale,
        weekStartsOn = firstDay, hourLabel = copy("hour"), minuteLabel = copy("minute"))
}

/** Shared by a list and its action buttons. Failed writes are never automatically replayed. */
internal class PageActions(private val scope: CoroutineScope) {
    var busy by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    /** The change tried last, so a page can say its [error] beside it. */
    var tried by mutableStateOf<String?>(null)
        private set
    var version by mutableIntStateOf(0)
        private set

    fun refresh() { version++ }
    fun clearError() { error = null }
    fun submit(id: String, failure: String, run: suspend () -> Unit) {
        submitRecovering(id, { failure }, run)
    }
    fun submitRecovering(id: String, onFailure: (Exception) -> String, run: suspend () -> Unit) {
        if (busy != null) return
        busy = id
        tried = id
        error = null
        scope.launch {
            try { run() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { this@PageActions.error = onFailure(error) }
            finally { busy = null }
        }
    }
}

@Composable
internal fun rememberActions(): PageActions {
    val scope = rememberCoroutineScope()
    return remember(scope) { PageActions(scope) }
}

internal data class Read<T>(
    val value: T? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val accessLost: Boolean = false,
    val denied: Boolean = false,
) {
    /** A revalidation can still block writes without replacing the visible page with a spinner. */
    val initialLoading: Boolean get() = loading && value == null
}
internal val Exception.accessLost: Boolean
    get() = this is PageFailure && code in setOf("HTTP_401", "HTTP_403", "HTTP_404", "HTTP_410")

internal suspend fun <T> Read<T>.failedRead(
    error: Exception, clearOnAccessLoss: Boolean, awaitRenewal: suspend (Read<T>) -> Unit,
): Read<T> {
    val expired = error is PageFailure && error.code == "HTTP_401"
    val withdraw = error.accessLost && (clearOnAccessLoss || !expired)
    val pending = if (withdraw) Read<T>(accessLost = true, denied = !expired) else copy(loading = true, failed = false)
    if (expired) awaitRenewal(pending)
    return pending.copy(loading = false, failed = true)
}

internal val LocalGrantRevision = compositionLocalOf { 0 }

@Composable
internal fun <T> readPage(key: Any, version: Int, load: suspend () -> T): Read<T> {
    return readPageWithPolicy(key, version, clearOnAccessLoss = false, load)
}

@Composable
internal fun <T> readPageWithPolicy(
    key: Any, version: Int, clearOnAccessLoss: Boolean, load: suspend () -> T,
): Read<T> {
    val scope = LocalPageCacheScope.current
    val site = load.javaClass.name
    val grantRevision = LocalGrantRevision.current
    var state by remember(scope, site, key) {
        val cached = PageReadCache.get(scope, site, key)
        @Suppress("UNCHECKED_CAST")
        val initial = if (cached != null) Read(value = cached.value as T?, loading = true) else Read()
        mutableStateOf(initial)
    }
    LaunchedEffect(scope, site, key, version, grantRevision) {
        val cached = PageReadCache.get(scope, site, key)
        if (!clearOnAccessLoss && version == 0 && cached != null && PageReadCache.isFresh(scope, cached)) {
            @Suppress("UNCHECKED_CAST")
            state = Read(value = cached.value as T?, loading = false)
            return@LaunchedEffect
        }
        var seededFromDisk = false
        if (state.value == null && !clearOnAccessLoss && PageReadCache.isCacheable(scope, site)) {
            val diskValue = try {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO + PageReadMode(cacheOnly = true)) {
                    load()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            if (diskValue != null) {
                seededFromDisk = true
                state = Read(value = diskValue, loading = true)
            }
        }
        state = state.copy(loading = true, failed = false, accessLost = false, denied = false)
        state = try {
            val fresh = if (version > 0 || seededFromDisk || clearOnAccessLoss) {
                kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) { load() }
            } else {
                load()
            }
            PageReadCache.put(scope, site, key, fresh)
            Read(value = fresh, loading = false)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (error is PageFailure && error.code == "HTTP_401" && scope != null) {
                PageReadCache.retire(scope.generation)
            } else if (error.accessLost) {
                PageReadCache.evict(scope, site, key)
            }
            state.failedRead(error, clearOnAccessLoss) { pending ->
                // PageSession already asked for a fresh credential. Its new revision cancels
                // this effect and restarts the read. Give the ten-second restore plus bridge
                // delivery a deadline so a missing callback still leaves an actionable retry.
                state = pending
                delay(RENEWAL_TIMEOUT_MS)
            }
        }
    }
    return state
}

@Composable
internal fun ChannelsLaunch(copy: PageCopy, open: (String) -> Unit) {
    var selected by remember { mutableStateOf<String?>(null) }
    val shortcuts = listOf(
        Triple("Unread messages", "/unread-messages", NessieIconName.Inbox),
        Triple("Threads", "/threads", NessieIconName.Conversations),
        Triple("Alerts", "/alerts", NessieIconName.Notifications),
        Triple("Channels", "/channels", NessieIconName.Channel),
        Triple("tasks.title", "/comms/tasks", NessieIconName.Checklist),
    )
    NessieScope(NessieScopeKind.Navigation) {
        NessieScreen(topBar = { NessieTopBar(title = copy("Channels")) }) {
            NessieSection {
                shortcuts.forEach { (name, path, icon) ->
                    NessieListRow(title = copy(name), isSelected = path == selected,
                        leading = NessieRowLeading.Icon(icon),
                        meta = if (path == selected) copy("Loading…") else null,
                        accessory = NessieRowAccessory.Chevron, onClick = { selected = path; open(path) })
                }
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
    NessieScreen(scrolls = false, topBar = {
        PageTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
    }) {
        controls()
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        var pulled by remember(actions) { mutableStateOf(false) }
        LaunchedEffect(read.loading) { if (!read.loading) pulled = false }
        PullToRefreshBox(isRefreshing = pulled && read.loading, onRefresh = {
            pulled = true
            actions.refresh()
        }) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = NessieSpace.s24)) {
                if (read.failed) item {
                    NessieErrorState(failure, onRetry = actions::refresh)
                }
                if (read.initialLoading) item { NessieSpinner(label = t("Loading…")) }
                content()
            }
        }
    }
}

/** A line of text with the page margin. `margin = false` where the card or block around it gives one. */
@Composable
internal fun PageNote(text: String, margin: Boolean = true) {
    NessieText(text, if (margin) Modifier.padding(NessieSpace.s16, NessieSpace.s8) else Modifier)
}

@Composable
internal fun PageButton(title: String, enabled: Boolean = true, margin: Boolean = true, onClick: () -> Unit) {
    NessieButton(title, onClick, if (margin) Modifier.padding(NessieSpace.s16, NessieSpace.s4) else Modifier,
        enabled = enabled)
}

internal data class Feed(val items: List<JSONObject>, val next: String?, val count: Int) {
    fun after(earlier: List<JSONObject>, keyOf: (JSONObject) -> String): Feed =
        copy(items = (earlier + items).associateBy(keyOf).values.toList())
}

internal class FeedState {
    private var earlier by mutableStateOf(Feed(emptyList(), null, 0))
    val cursor get() = earlier.next
    var attempt by mutableIntStateOf(0)
        private set

    fun more(visible: Feed) {
        if (visible.next == null) return
        earlier = visible
        // A retry has exactly the same cursor. Give it its own read without resetting the list.
        attempt++
    }

    fun reset() {
        earlier = Feed(emptyList(), null, 0)
        attempt = 0
    }

    fun showing(read: Read<Feed>, keyOf: (JSONObject) -> String): Feed {
        if (read.accessLost) return Feed(emptyList(), null, 0)
        if (cursor != null && read.failed) return earlier
        return read.value?.after(earlier.items, keyOf) ?: earlier
    }
}

/** A failed continuation belongs beside the rows it follows. Retry only that read. */
internal data class PagedFeed(val read: Read<Feed>, val page: Feed, val state: FeedState) {
    private val continuing get() = !read.accessLost && state.cursor != null
    val listRead get() = if (continuing) read.copy(value = page, loading = false, failed = false) else read
    val hasFooter get() = page.next != null || (continuing && read.loading)

    @Composable
    fun Footer(failure: String, beforeMore: () -> Unit = {}) {
        val phase = when {
            read.loading -> NessiePagingState.Loading
            continuing && read.failed -> NessiePagingState.Failed(failure)
            else -> NessiePagingState.More
        }
        NessieLoadMore(phase, { beforeMore(); state.more(page) })
    }
}

@Composable
internal fun pagedFeed(
    filter: Boolean, actions: PageActions, keyOf: (JSONObject) -> String, load: suspend (String?) -> Feed,
): PagedFeed {
    val state = remember(filter, actions.version, LocalGrantRevision.current) { FeedState() }
    val cursor = state.cursor
    // Cache just the response for this cursor. The prefix belongs to this visit and may change live.
    val read = readPage(filter to cursor, actions.version + state.attempt) { load(cursor) }
    val page = remember(state, state.attempt, read) { state.showing(read, keyOf) }
    return PagedFeed(read, page, state)
}
