package works.nessie.chat

import android.text.format.Formatter
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What Get Info is about: a page, or the top of a space. */
internal sealed class DocsSubject(val id: String, val title: String) {
    class Page(val page: DocsPage) : DocsSubject(page.id, page.title)
    class Space(id: String, name: String) : DocsSubject(id, name)

    val isSharedByLink get() = this is Page && page.value.optBoolean("sharedByLink")

    suspend fun info(session: PageSession): JSONObject =
        if (this is Page) DocsApi.info(session, id) else DocsApi.spaceInfo(session, id)
}

/** What a page is: its size, what it holds, where it is, when it was made and who can see it. */
@Composable
internal fun DocsInfoContent(session: PageSession, subject: DocsSubject, reindexed: () -> Unit = {}) {
    var found by remember(subject.id) { mutableStateOf<Pair<JSONObject, DocsNames>?>(null) }
    var failure by remember(subject.id) { mutableStateOf<String?>(null) }
    var retrying by remember(subject.id) { mutableStateOf(false) }
    var retried by remember(subject.id) { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(subject.id, retried) {
        try {
            val info = subject.info(session)
            found = info to DocsNames.load(session)
            failure = null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("info.loadFailed"))
        }
    }
    failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val (info, names) = found ?: return
    val context = LocalContext.current
    fun bytes(key: String) = Formatter.formatShortFileSize(context, info.text(key).toLongOrNull() ?: 0)
    fun day(key: String): String {
        val instant = runCatching { Instant.parse(info.text(key)) }.getOrNull() ?: return info.text(key)
        return DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            .withLocale(session.copy.locale).withZone(ZoneId.systemDefault()).format(instant)
    }
    val home = info.obj("home")
    NessieSection(title = subject.title) {
        NessieValueRow(session.docs("info.kind"), infoKind(session, info.text("kind"), subject.title))
        NessieValueRow(session.docs("info.size"), bytes("sizeBytes"))
        if (info.text("storageBytes") != info.text("sizeBytes")) {
            val kept = info.optInt("retainedVersions")
            val earlier = if (kept > 0) " " + session.docsCount("info.earlier", kept) else ""
            NessieValueRow(session.docs("info.onDisk"), bytes("storageBytes") + earlier)
        }
        if (holdsPages(info)) {
            NessieValueRow(session.docs("info.contains"), infoContents(session, info))
        }
        val trail = listOf(home.text("spaceName")) + home.rows("parentPath").map { it.text("title") }
        NessieValueRow(session.docs("info.where"), trail.joinToString(" › "))
        val author = names.name(session, "user", info.text("createdBy"))
        NessieValueRow(session.docs("info.created"), "${day("createdAt")} ${session.docs("info.by")} $author")
        NessieValueRow(session.docs("info.modified"), day("updatedAt"))
        infoSearch(session, info)?.let { NessieValueRow(session.docs("info.search"), it) }
        NessieValueRow(session.docs("info.sharing"), infoSharing(session, info, names, subject))
    }
    if (subject is DocsSubject.Page && info.optBoolean("canRetryIndexing") &&
        info.obj("ownIndexing").text("state") == "failed") {
        NessiePageMargin {
            NessieButton(
                session.docs("indexing.retry"), icon = NessieIconName.Refresh, isLoading = retrying,
                onClick = {
                    if (retrying) return@NessieButton
                    retrying = true
                    scope.launch {
                        try {
                            DocsApi.reindex(session, subject.id)
                            reindexed()
                            retried += 1
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: Exception) {
                            failure = error.refusal(session.docs("indexing.couldNotStart"))
                        } finally {
                            retrying = false
                        }
                    }
                },
            )
        }
    }
}

/** The top of a space holds things as a folder does. */
private fun holdsPages(info: JSONObject) = info.text("kind") in setOf("folder", "space")

private fun infoKind(session: PageSession, kind: String, title: String): String = when (kind) {
    "folder", "space" -> session.docs("info.kindFolder")
    "document" -> session.docs("info.kindDocument")
    "spreadsheet" -> session.docs("info.kindSpreadsheet")
    "package" -> session.docs("info.kindWireframe")
    else -> {
        val ending = title.substringAfterLast('.', "").uppercase()
        val file = session.docs("info.kindFile")
        if (ending.isEmpty()) file else "$file ($ending)"
    }
}

private fun infoContents(session: PageSession, info: JSONObject): String {
    val counts = info.obj("counts")
    val parts = listOf("folders", "documents", "spreadsheets", "files").mapNotNull { name ->
        val count = counts.optInt(name)
        if (count > 0) session.docsCount("info.$name", count) else null
    }
    val body = if (parts.isEmpty()) session.docs("info.nothing") else parts.joinToString(", ")
    return if (info.optBoolean("truncated")) "$body (${session.docs("info.countedUpTo")})" else body
}

private fun infoSearch(session: PageSession, info: JSONObject): String? {
    if (!holdsPages(info)) return DocsBadges.searchSentence(session, info.obj("ownIndexing"))
    val indexing = info.obj("indexing")
    val indexed = indexing.optInt("indexed")
    val pending = indexing.optInt("pending")
    val left = indexing.optInt("notIndexed")
    if (indexed + pending + left == 0) return null
    return session.docs("info.searchCounts", "indexed" to indexed, "pending" to pending, "notIndexed" to left)
}

private fun infoSharing(session: PageSession, info: JSONObject, names: DocsNames, subject: DocsSubject): String {
    val access = info.obj("access")
    val line = if (access.text("mode") == "personal") {
        val count = access.optInt("shareCount")
        if (count > 0) session.docsCount("access.people", count) else session.docs("share.onlyYou")
    } else {
        docsReadout(session, info, names).first
    }
    return if (subject.isSharedByLink) "$line · ${session.docs("badge.sharedByLink")}" else line
}
