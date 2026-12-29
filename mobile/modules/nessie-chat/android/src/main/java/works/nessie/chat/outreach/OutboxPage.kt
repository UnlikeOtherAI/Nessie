package works.nessie.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal const val outboxApi = "$clientMarketingApi/outbox"
private val outboxViews = listOf("to_review", "scheduled", "with_agent", "sent", "skipped")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OutboxPage(session: PageSession, id: String, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    val criteria = listOf("conversationId", "contactId", "lifecycle", "unsent")
        .map { it to session.uri.getQueryParameter(it).orEmpty() }.filter { it.second.isNotEmpty() }
        .let { values ->
            if (values.contains("unsent" to "true")) values.filter { it.first != "lifecycle" } else values
        }
    val views = when {
        criteria.contains("unsent" to "true") -> outboxViews.take(3)
        criteria.any { it.first == "lifecycle" } -> outboxViews.dropLast(1)
        else -> outboxViews
    }
    val defaultView = if (criteria.any { it.first in listOf("unsent", "lifecycle") }) "" else "to_review"
    var view by remember(session.uri.toString()) {
        mutableStateOf(session.uri.getQueryParameter("view")?.takeIf { it in views } ?: defaultView)
    }
    var mine by remember { mutableStateOf(session.uri.getQueryParameter("mine") == "true") }
    var request by remember(session.uri.toString()) { mutableStateOf(session.uri.getQueryParameter("request").orEmpty()) }
    var delivery by remember { mutableStateOf(session.uri.getQueryParameter("delivery").orEmpty()) }
    val filters = criteria + listOf("request" to request, "view" to view, "mine" to if (mine) "true" else "",
        "delivery" to if (view == "sent") delivery else "")
    val queuePath = clientMarketingQuery(outboxHome, *filters.toTypedArray())
    fun clearScope(key: String) {
        session.open(clientMarketingQuery(outboxHome, *filters.filter { it.first != key }.toTypedArray()))
    }

    if (id.isNotEmpty()) {
        LaunchedEffect(queuePath) {
            if (!OutboxOrder.matches(session.route, queuePath)) {
                try {
                    val queue = session.get(clientMarketingQuery("$outboxApi/items", *filters.toTypedArray()))
                    if (session.active()) {
                        OutboxOrder.remember(session.route, queuePath, queue.rows("items").map { it.id })
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { /* The queue remains available from Back. */ }
            }
        }
        key(id) { OutboxReader(session, id, queuePath, filters, actions) }
        return
    }

    val store = remember(session.route.owner, session.route.generation, queuePath) {
        OutboxStore.state(session.route, queuePath)
    }
    val scope = rememberCoroutineScope()
    var filtersOpen by remember { mutableStateOf(false) }
    var confirmSendAll by remember(queuePath) { mutableStateOf<List<Pair<String, Int>>>(emptyList()) }
    var notice by remember { mutableStateOf<Pair<String, NessieTone>?>(null) }
    var refreshTrigger by remember { mutableIntStateOf(0) }
    val lifecycleStage = criteria.firstOrNull { it.first == "lifecycle" }?.second.orEmpty()
    val activeFilters = outboxActiveFilterCount(mine, request, delivery, lifecycleStage)
    val showSendAll = view == "to_review" || view == "scheduled"
    fun hasEdit(itemId: String) = OutboxEdits.blocksQueue(session.route, itemId)
    val sendable = if (showSendAll) outboxSendAllVersions(store.rows, ::hasEdit) else emptyList()

    var loadedCursors by remember(queuePath, LocalGrantRevision.current) { mutableStateOf<List<String>>(emptyList()) }

    suspend fun sync(silent: Boolean, more: Boolean = false) {
        if (more && (store.loading || store.cursor.isEmpty())) return
        if (!silent) store.loading = true
        store.failed = false
        try {
            val nextCursorToLoad = if (more) store.cursor else ""
            val queryFilters = if (more) filters + ("cursor" to nextCursorToLoad) else filters
            val page = kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) {
                session.get(clientMarketingQuery("$outboxApi/items", *queryFilters.toTypedArray()))
            }
            val summaryQuery = clientMarketingQuery("$outboxApi/summary", "mine" to if (mine) "true" else "")
            val summaryData = kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) {
                session.get(summaryQuery)
            }
            if (!session.active()) return
            val incoming = page.rows("items")
            if (more) {
                if (nextCursorToLoad.isNotEmpty() && nextCursorToLoad !in loadedCursors) {
                    loadedCursors = loadedCursors + nextCursorToLoad
                }
                store.rows = (store.rows + incoming).distinctBy { it.id }
                store.cursor = page.text("nextCursor")
                store.truncated = page.optBoolean("truncated")
            } else {
                var merged = incoming
                var lastCursor = page.text("nextCursor")
                var truncated = page.optBoolean("truncated")
                for (extraCursor in loadedCursors) {
                    val extraPage = runCatching {
                        kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) {
                            session.get(clientMarketingQuery("$outboxApi/items", *(filters + ("cursor" to extraCursor)).toTypedArray()))
                        }
                    }.getOrNull() ?: break
                    merged = (merged + extraPage.rows("items")).distinctBy { it.id }
                    lastCursor = extraPage.text("nextCursor")
                    truncated = extraPage.optBoolean("truncated")
                }
                store.rows = merged
                store.cursor = lastCursor
                store.truncated = truncated
            }
            store.summary = summaryData
            store.loaded = true
            store.failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (!store.loaded) store.failed = true
        } finally {
            store.loading = false
        }
    }

    LaunchedEffect(queuePath, LocalGrantRevision.current, actions.version, refreshTrigger) {
        sync(silent = store.loaded)
    }

    LaunchedEffect(session.route.owner, queuePath) {
        while (session.active()) {
            try {
                session.inboxActivity { refreshTrigger++ }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { delay(3_000) }
        }
    }

    LaunchedEffect(queuePath, store.rows.any { it.text("status") == "sending" }) {
        val interval = if (store.rows.any { it.text("status") == "sending" }) 4_000L else 30_000L
        while (session.active()) {
            delay(interval)
            if (actions.busy == null) sync(silent = true)
        }
    }

    fun quickSkip(item: JSONObject) {
        if (hasEdit(item.id) || !outboxCanQuickSkip(item)) return
        actions.submit("skip-${item.id}", session.copy("Could not complete this action. Try again.")) {
            val updated = session.post(
                "$outboxApi/items/${segment(item.id)}/skip",
                clientMarketingBody("expectedRevision" to item.optInt("revision")),
            )
            OutboxStore.applyUpdated(session.route, queuePath, updated, filters)
            sync(silent = true)
        }
    }

    fun quickSend(item: JSONObject) {
        if (hasEdit(item.id) || !outboxCanQuickSend(item)) return
        actions.submit("send-${item.id}", session.copy("Could not complete this action. Try again.")) {
            val updated = session.post(
                "$outboxApi/items/${segment(item.id)}/send",
                clientMarketingBody(
                    "expectedRevision" to item.optInt("revision"),
                    "message" to item.obj("message"),
                ),
            )
            OutboxStore.applyUpdated(session.route, queuePath, updated, filters)
            sync(silent = true)
        }
    }

    fun runSendAll(confirmed: List<Pair<String, Int>>) {
        if (!showSendAll || confirmed.isEmpty()) return
        actions.submit("send-all", session.copy("Could not complete this action. Try again.")) {
            val payload = JSONObject().put("view", view)
            payload.put("confirmed", JSONArray(confirmed.map { (itemId, revision) ->
                clientMarketingBody("id" to itemId, "expectedRevision" to revision)
            }))
            if (mine) payload.put("mine", true)
            if (request.isNotEmpty()) payload.put("request", request)
            if (lifecycleStage.isNotEmpty()) payload.put("lifecycle", lifecycleStage)
            if (criteria.contains("unsent" to "true")) payload.put("unsent", true)
            val result = session.post("$outboxApi/send-all", payload)
            val queued = result.optInt("queued")
            val skipped = result.optInt("skipped")
            notice = when {
                queued > 0 && skipped > 0 -> outreachCopy(
                    session, "b.sendAll.startedWithSkipped", "queued" to queued, "skipped" to skipped,
                ) to NessieTone.Success
                queued > 0 -> outreachCopy(session, "b.sendAll.started", "count" to queued) to NessieTone.Success
                else -> label("b.sendAll.noneQueued") to NessieTone.Info
            }
            sync(silent = true)
        }
    }

    // Send all stands left of the filter, and of Help beside it.
    val barButtons = if (hasAssistantDoorway()) 2 else 1
    NessieScreen(
        scrolls = false,
        width = NessieScreenWidth.Full,
        topBar = {
            Box(Modifier.fillMaxWidth()) {
                PageTopBar(
                    title = label("b.title"),
                    leading = NessieBarLeading.Back { session.emit("back") },
                    actions = listOf(
                        NessieBarAction(
                            icon = NessieIconName.Filter,
                            label = label("b.filters.open"),
                            badge = activeFilters,
                            onClick = { filtersOpen = true },
                        ),
                    ),
                )
                NessieScope(NessieScopeKind.Bar) {
                    Box(
                        Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = NessieSize.touchTarget * barButtons + NessieSpace.s4,
                                bottom = NessieSize.borderWidth)
                            .height(NessieSize.barHeight),
                        contentAlignment = Alignment.Center,
                    ) {
                        AnimatedVisibility(
                            visible = showSendAll,
                            enter = fadeIn() + scaleIn(initialScale = 0.75f),
                            exit = fadeOut() + scaleOut(targetScale = 0.75f),
                        ) {
                            OutboxDoublePaperplaneButton(
                                label = label("b.sendAll.action"),
                                enabled = actions.busy == null && sendable.isNotEmpty(),
                                onClick = { confirmSendAll = sendable },
                            )
                        }
                    }
                }
            }
        },
    ) {
        OutboxCategoryBar(
            session = session,
            views = views,
            selectedView = view,
            includeAll = defaultView.isEmpty(),
            counts = store.summary?.obj("counts"),
            onSelect = { next -> view = next },
        )
        OutboxScopeChips(
            session,
            unsent = criteria.contains("unsent" to "true"),
            stage = outboxStageName(store, lifecycleStage),
            request = if (request.isEmpty()) "" else (store.summary?.rows("requests").orEmpty()
                .clientMarketingOptions().firstOrNull { it.first == request }?.second ?: label("b.menu.requests")),
            clearUnsent = { clearScope("unsent") },
            clearStage = { clearScope("lifecycle") },
            clearRequest = { request = "" },
        )
        notice?.let { (text, tone) ->
            Box(Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8)) {
                NessieNotice(text, tone = tone)
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        PullToRefreshBox(
            isRefreshing = store.loading && store.loaded,
            onRefresh = { scope.launch { sync(silent = false) } },
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = NessieSpace.s24)) {
                if (store.failed && !store.loaded) {
                    item(key = "error") {
                        NessieErrorState(session.copy("Could not load messages.")) {
                            scope.launch { sync(silent = false) }
                        }
                    }
                } else if (!store.loaded) {
                    item(key = "loading") {
                        NessieSpinner(label = session.copy("Loading…"))
                    }
                } else if (store.rows.isEmpty()) {
                    item(key = "empty") {
                        OutboxEmpty(
                            session, view = view, delivery = delivery, mine = mine,
                            criteria = criteria, request = request, counts = store.summary?.obj("counts"),
                            openStage = { stage ->
                                val next = criteria.filter { it.first != "lifecycle" && it.first != "view" } +
                                    ("view" to view) + ("lifecycle" to stage)
                                session.open(clientMarketingQuery(outboxHome, *next.toTypedArray()))
                            },
                        ) { session.open(clientMarketingQuery(outboxHome, "view" to view)) }
                    }
                } else {
                    items(store.rows, key = { it.id }) { item ->
                        Column(Modifier.animateItem()) {
                            OutboxRow(
                                session = session,
                                item = item,
                                onOpen = {
                                    OutboxOrder.remember(session.route, queuePath, store.rows.map { it.id })
                                    session.open(clientMarketingQuery(
                                        "$outboxHome/${segment(item.id)}",
                                        *filters.toTypedArray(),
                                    ))
                                },
                                onQuickSkip = { quickSkip(item) },
                                onQuickSend = { quickSend(item) },
                            )
                            NessieDivider(inset = NessieSpace.s16)
                        }
                    }
                    if (store.truncated && store.cursor.isEmpty()) {
                        item(key = "truncated") { PageNote(label("b.queue.truncated")) }
                    }
                    if (store.cursor.isNotEmpty()) {
                        item(key = "more") {
                            NessieLoadMore(
                                if (store.loading) NessiePagingState.Loading else NessiePagingState.More,
                                onClick = { scope.launch { sync(silent = false, more = true) } },
                                title = label("b.queue.more"),
                            )
                        }
                    }
                }
            }
        }
    }

    val requests = (store.summary?.rows("requests").orEmpty().clientMarketingOptions() +
        store.rows.map { it.text("requestId") to it.text("requestTitle") })
        .filter { it.first.isNotEmpty() && it.second.isNotEmpty() }.distinctBy { it.first }

    NessieSheet(
        title = label("b.filters.title"),
        isPresented = filtersOpen,
        onClose = { filtersOpen = false },
    ) {
        NessieSwitchRow(label("mine"), mine, { mine = it })
        if (lifecycleStage.isNotEmpty()) {
            NessieValueRow(label("b.sales.title"), outboxStageName(store, lifecycleStage))
        }
        if (requests.isNotEmpty() || request.isNotEmpty()) {
            val defaults = listOf("" to label("r.recipients.filters.all")) +
                if (request.isNotEmpty() && requests.none { it.first == request })
                    listOf(request to label("b.menu.requests")) else emptyList()
            ClientMarketingChoice(label("b.menu.requests"), request, defaults + requests) { request = it }
        }
        if (view == "sent") {
            ClientMarketingChoice(
                label("b.tracking.outcome"),
                delivery,
                listOf("" to label("r.recipients.filters.all")) +
                    listOf(
                        "bounced", "sent", "failed_address", "failed_temporary", "failed_full", "failed_policy",
                        "failed", "delayed", "delivered", "relayed", "expanded", "delivery_unknown", "loaded",
                        "pending", "off",
                    ).map {
                        it to label("b.tracking." + when (it) {
                            "bounced" -> "emailBounced"
                            "loaded" -> "imageLoaded"
                            else -> it
                        })
                    },
            ) { delivery = it }
        }
        if (activeFilters > 0) {
            PageButton(label("b.filters.clear")) {
                mine = false
                request = ""
                delivery = ""
                filtersOpen = false
                if (lifecycleStage.isNotEmpty()) session.open(clientMarketingQuery(outboxHome,
                    "view" to view, "unsent" to if (criteria.contains("unsent" to "true")) "true" else ""))
            }
        }
    }

    // NessieConfirm dismisses before invoking onConfirm. Keep the batch that was displayed.
    val confirmed = confirmSendAll
    NessieConfirm(
        isPresented = confirmed.isNotEmpty(),
        title = outreachCopy(session, "b.sendAll.confirmTitle", "count" to confirmed.size),
        message = outreachCopy(session, "b.sendAll.confirmBody", "count" to confirmed.size),
        confirmTitle = label("b.sendAll.confirm"),
        cancelTitle = label("r.actions.cancel"),
        destructive = false,
        onDismiss = { confirmSendAll = emptyList() },
        onConfirm = { runSendAll(confirmed) },
    )
}
