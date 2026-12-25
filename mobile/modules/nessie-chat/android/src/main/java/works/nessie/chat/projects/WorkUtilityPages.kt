package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private const val FEEDBACK_PICTURE_LIMIT = 8 * 1024 * 1024
private const val PICTURE_WIDTH = 1280

/** A public picture, read without any sign-in and no larger than the screen needs. */
private suspend fun publicPicture(address: String): Bitmap = withContext(Dispatchers.IO) {
    val connection = URL(address).openConnection() as HttpURLConnection
    try {
        connection.connectTimeout = 15_000
        connection.readTimeout = 15_000
        val bytes = ByteArrayOutputStream()
        connection.inputStream.use { input ->
            val buffer = ByteArray(16 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                check(bytes.size() + count <= FEEDBACK_PICTURE_LIMIT)
                bytes.write(buffer, 0, count)
            }
        }
        val data = bytes.toByteArray()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
        var sample = 1
        while (bounds.outWidth / sample > PICTURE_WIDTH) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        checkNotNull(BitmapFactory.decodeByteArray(data, 0, data.size, options))
    } finally {
        connection.disconnect()
    }
}

/** An article's picture, or the preview of its video: a tap on a video opens it outside the app. */
@Composable
private fun NewsMedia(session: PageSession, article: JSONObject) {
    val videoId = article.text("youtubeId")
    val picture = article.text("imageUrl")
        .ifEmpty { if (videoId.isEmpty()) "" else "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" }
    val watch = if (videoId.isEmpty()) null else cardExternalUrl(article.text("youtubeUrl"))
    if (picture.isEmpty() && watch == null) return
    val cache = LocalContext.current.cacheDir
    val browser = LocalUriHandler.current
    val version = article.text("updatedAt")
    var bitmap by remember(picture, version) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(picture, version) { mutableStateOf(false) }
    LaunchedEffect(picture, version) {
        val external = cardExternalUrl(picture)
        try {
            bitmap = when {
                // An uploaded picture is read with the person's own sign-in.
                picture.startsWith("/api/") -> session.attachmentImage(picture, cache)
                external != null -> publicPicture(external)
                else -> null
            }
            failed = bitmap == null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failed = true
        }
    }
    val label = session.proj(if (watch != null) "announcements.playArticle" else "announcements.imageAlt",
        "title" to article.text("title"))
    val press = if (watch == null) Modifier else Modifier.clickable(onClickLabel = label, role = Role.Button) {
        runCatching { browser.openUri(watch) }
    }
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).then(press), contentAlignment = Alignment.Center) {
        val shown = bitmap
        if (shown != null) {
            Image(shown.asImageBitmap(), label, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else if (!failed) {
            NessieSpinner()
        } else if (watch == null) {
            NessieIcon(NessieIconName.Image)
        }
        if (watch != null) NessieIcon(NessieIconName.Play, size = NessieIconSize.Lg)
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
            PageTopBar(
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
                                NewsMedia(session, article)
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
    var file by remember { mutableStateOf<FeedbackFile?>(null) }
    val links = LocalUriHandler.current
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val presented = LocalPagePresented.current

    fun compose(attached: FeedbackFile?) {
        title = ""
        details = ""
        file = attached
        showCompose = true
    }
    LaunchedEffect(presented) {
        if (presented) ShakeReport.take(session.route.generation)?.let(::compose)
    }

    val read = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/billing-platform/feedback")
    }
    var older by remember(read.value) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(read.value) { mutableStateOf(nextCursor(read.value)) }
    var more by remember(read.value) { mutableStateOf<NessiePagingState>(NessiePagingState.More) }

    fun loadMore() {
        val asked = cursor ?: return
        if (more == NessiePagingState.Loading) return
        more = NessiePagingState.Loading
        scope.launch {
            try {
                val page = session.page(conversationQuery("/api/v1/billing-platform/feedback", "cursor" to asked))
                older = older + page.rows("data")
                cursor = nextCursor(page)
                more = NessiePagingState.More
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                more = NessiePagingState.Failed(session.proj("feedback.list.error"))
            }
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("feedback.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = {
            NessieFAB(NessieIconName.Plus, session.proj("feedback.compose.heading"), onClick = { compose(null) })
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
                val items = (read.value?.rows("data").orEmpty() + older).distinctBy { it.id }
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
                                    item.text("attachmentFilename").let { if (it.isEmpty()) "" else "📎 $it" },
                                ).ifEmpty { null },
                                accessory = if (status.isEmpty()) {
                                    null
                                } else {
                                    NessieRowAccessory.Pill(label, projStatusTone(status))
                                },
                            )
                            val issue = item.text("githubIssueUrl")
                            if (issue.startsWith("https://")) {
                                val number = item.optInt("githubIssueNumber")
                                NessieLink(
                                    session.proj(
                                        "feedback.list.viewIssue",
                                        "number" to if (number > 0) " #$number" else "",
                                    ),
                                    { links.openUri(issue) },
                                )
                            }
                        }
                    }
                }
                if (cursor != null) NessieLoadMore(more, onClick = ::loadMore)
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
                val body = JSONObject().put("title", t).put("body", b)
                file?.let { body.put("attachmentId", it.upload(context, session).getString("id")) }
                session.exchange("/api/v1/billing-platform/feedback", "POST", body)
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
        NessiePageMargin {
            FeedbackAttachmentField(session, file, actions.busy != null) { file = it }
        }
    }
}

private fun nextCursor(page: JSONObject?): String? {
    val meta = page?.obj("meta") ?: return null
    return meta.text("nextCursor").takeIf { meta.optBoolean("hasMore") && it.isNotEmpty() }
}
