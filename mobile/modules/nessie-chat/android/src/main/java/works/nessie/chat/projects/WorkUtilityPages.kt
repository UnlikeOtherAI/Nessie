package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun GlobalSearchNativePage(session: PageSession) {
    var query by remember { mutableStateOf(session.uri.getQueryParameter("query").orEmpty()) }
    val initialMode = if (session.uri.getQueryParameter("mode") == "semantic") "semantic" else "fulltext"
    var mode by remember { mutableStateOf(initialMode) }
    var hits by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var searched by remember { mutableStateOf(false) }

    LaunchedEffect(query, mode) {
        val trimmed = query.trim()
        if (trimmed.length < 2) {
            hits = emptyList()
            loading = false
            failed = false
            searched = false
            return@LaunchedEffect
        }
        delay(250)
        loading = true
        failed = false
        val wireMode = if (mode == "semantic") "hybrid" else "lexical"
        runCatching {
            session.projObj("/api/v1/messaging/search?query=${segment(trimmed)}&mode=$wireMode").rows("hits")
        }.onSuccess {
            hits = it
            searched = true
        }.onFailure {
            failed = true
        }
        loading = false
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("search.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
    ) {
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.placeholder"))
        }
        NessiePageMargin {
            NessieSegmentedControl(
                session.proj("search.modeLabel"),
                mode,
                { mode = it },
                listOf(
                    NessieOption("fulltext", session.proj("search.fulltext")),
                    NessieOption("semantic", session.proj("search.semantic")),
                ),
            )
        }
        when {
            query.trim().length < 2 -> NessieEmptyState(session.proj("search.enterQuery"), icon = NessieIconName.Search)
            loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            failed -> NessieErrorState(session.proj("search.searchFailed"))
            hits.isEmpty() && searched -> NessieEmptyState(
                session.proj("search.noResults"),
                icon = NessieIconName.Search,
            )
            else -> {
                val grouped = hits.groupBy { it.text("kind") }
                grouped.keys.sorted().forEach { kind ->
                    val key = "search.kinds.$kind"
                    val translated = session.proj(key)
                    val header = if (translated == key) kind.replaceFirstChar { it.uppercase() } else translated
                    NessieSection(title = header) {
                        grouped[kind].orEmpty().forEach { hit ->
                            val card = hit.obj("card")
                            val passage = hit.obj("passage").text("text")
                            val dest = card.text("destination")
                            NessieListRow(
                                card.text("title"),
                                subtitle = projDetails(passage, card.text("context")).ifEmpty { null },
                                leading = NessieRowLeading.Icon(NessieIconName.Search, NessieTone.Accent),
                                accessory = if (dest.isEmpty()) null else NessieRowAccessory.Chevron,
                                onClick = if (dest.isEmpty()) null else ({ session.open(dest) }),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun NewsNativePage(session: PageSession) {
    val actions = rememberActions()
    var muted by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(session.route.owner, actions.version) {
        val feed = session.projObj("/api/v1/billing-platform/news")
        muted = feed.optBoolean("notificationsMuted")
        val maxVersion = feed.rows("articles").maxOfOrNull { it.optInt("publicationVersion") } ?: 0
        if (feed.optInt("unreadCount") > 0 && maxVersion > 0) {
            runCatching {
                session.exchange(
                    "/api/v1/billing-platform/news/read",
                    "POST",
                    JSONObject().put("throughVersion", maxVersion),
                )
            }
        }
        feed
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("announcements.newsTitle"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NewsReleaseRows(session, !read.failed && read.value?.optBoolean("internalNotes") == true)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("announcements.newsLoadFailed"),
                onRetry = actions::refresh,
            )
            else -> {
                val articles = read.value?.rows("articles").orEmpty()
                NessieSection {
                    NessieSwitchRow(
                        title = session.proj("announcements.muteNotifications"),
                        value = muted,
                        onChange = { next ->
                            muted = next
                            actions.submit("mute-news", session.proj("announcements.muteSaveFailed")) {
                                session.exchange(
                                    "/api/v1/billing-platform/news/preferences",
                                    "PATCH",
                                    JSONObject().put("notificationsMuted", next),
                                )
                            }
                        },
                    )
                }
                if (articles.isEmpty()) {
                    NessieEmptyState(session.proj("announcements.noNews"), icon = NessieIconName.Announcements)
                } else {
                    articles.forEach { article ->
                        NessiePageMargin {
                            NessieCard {
                                NessieCardHeader(
                                    title = article.text("title"),
                                    eyebrow = session.copy.date(article.text("publishedAt")).ifEmpty { null },
                                )
                                val body = article.text("body")
                                if (body.isNotEmpty()) NessieText(body, role = NessieTextRole.Body)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun FeedbackNativePage(session: PageSession) {
    val actions = rememberActions()
    var showCompose by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    var details by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(session.route.owner, actions.version) {
        session.projRows("/api/v1/billing-platform/feedback")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("feedback.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = {
            NessieFAB(NessieIconName.Plus, session.proj("feedback.compose.heading"), onClick = {
                title = ""
                details = ""
                showCompose = true
            })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("feedback.list.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val items = read.value.orEmpty()
                NessieSection(title = session.proj("feedback.list.heading")) {
                    if (items.isEmpty()) {
                        NessieEmptyState(session.proj("feedback.list.empty"), icon = NessieIconName.Message)
                    } else {
                        items.forEach { item ->
                            val status = item.text("status")
                            val key = "feedback.status.$status"
                            val translated = session.proj(key)
                            val label = if (translated == key) {
                                status.replaceFirstChar { it.uppercase() }
                            } else {
                                translated
                            }
                            NessieListRow(
                                item.text("title"),
                                subtitle = projDetails(
                                    item.text("body"),
                                    session.copy.date(item.text("createdAt")),
                                ).ifEmpty { null },
                                accessory = if (status.isEmpty()) {
                                    null
                                } else {
                                    NessieRowAccessory.Pill(label, projStatusTone(status))
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("feedback.compose.heading"),
        isPresented = showCompose,
        onClose = { showCompose = false },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            title = session.proj("common.siteAgent.send"),
            enabled = title.trim().isNotEmpty() && details.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "send-feedback",
        ) {
            val t = title.trim()
            val b = details.trim()
            actions.submit("send-feedback", session.proj("common.forms.actionFailed")) {
                session.exchange(
                    "/api/v1/billing-platform/feedback",
                    "POST",
                    JSONObject().put("title", t).put("body", b),
                )
                showCompose = false
                toast = NessieToast(session.proj("feedback.status.sent"))
                actions.refresh()
            }
        },
    ) {
        NessiePageMargin {
            NessieNotice(session.proj("feedback.compose.description"), tone = NessieTone.Info)
        }
        NessiePageMargin {
            NessieFormField(session.proj("feedback.compose.title"), isRequired = true) {
                NessieTextField(title, { title = it }, session.proj("feedback.compose.titlePlaceholder"))
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("feedback.compose.details"), isRequired = true) {
                NessieTextArea(details, { details = it }, session.proj("feedback.compose.detailsPlaceholder"))
            }
        }
    }
}
