package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Files shown some other way, as on the web: pictures, PDFs, plain text and original workbooks. */
private val withoutReadable = setOf(
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "xlsx",
    "txt", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml", "css", "ts", "tsx", "js", "jsx", "mjs", "cjs",
    "py", "rb", "php", "go", "rs", "java", "c", "h", "cpp", "hpp", "cs", "swift", "kt", "sh", "bash", "sql",
    "toml", "ini", "log", "env", "conf", "properties",
)

internal fun docsReadableOffered(page: DocsPage): Boolean =
    DocsFileKind.of(page.title) == DocsFileKind.Other &&
        page.title.substringAfterLast('.', "").lowercase() !in withoutReadable &&
        page.value.optJSONObject("latestVersion")?.text("sourceContentHash").isNullOrEmpty()

/**
 * The text the server reads from a file the phone has no reader of its own for: its parts, and a search in them.
 * The system viewer above stays the way to see the page itself.
 */
@Composable
internal fun DocsReadablePreview(session: PageSession, page: DocsPage, version: DocsVersion) {
    var draft by remember(version.id) { mutableStateOf("") }
    var query by remember(version.id) { mutableStateOf("") }
    var section by remember(version.id) { mutableIntStateOf(0) }
    var searchPage by remember(version.id) { mutableIntStateOf(0) }
    var jump by remember(version.id) { mutableStateOf("") }
    var contents by remember(version.id) { mutableStateOf<JSONObject?>(null) }
    var unsupported by remember(version.id) { mutableStateOf(false) }
    var tooLarge by remember(version.id) { mutableStateOf(false) }
    var failed by remember(version.id) { mutableStateOf(false) }
    var again by remember(version.id) { mutableStateOf(false) }
    var revision by remember(version.id) { mutableIntStateOf(0) }

    LaunchedEffect(version.id, section, searchPage, query, revision) {
        do {
            val path = docsQuery(
                "/api/v1/knowledge/pages/${segment(page.id)}/versions/${segment(version.id)}/contents",
                "draftRevision" to version.draftRevision.toString(),
                "section" to (if (query.isEmpty()) section else 0).toString(),
                "take" to if (query.isEmpty()) "1" else "10",
                "skip" to (if (query.isEmpty()) 0 else searchPage * 10).toString(),
                "query" to query,
                "retry" to if (again) "1" else "",
            )
            again = false
            val read = try {
                session.get(path)
            } catch (error: PageFailure) {
                when (error.detail?.text("code")) {
                    "DOCUMENT_PREVIEW_UNSUPPORTED" -> unsupported = true
                    "DOCUMENT_PROCESSING_LIMIT" -> tooLarge = true
                    else -> failed = true
                }
                return@LaunchedEffect
            }
            contents = read
            failed = false
            val waiting = read.text("status") in setOf("queued", "processing")
            if (waiting) delay(1500)
        } while (waiting)
    }

    fun open(part: Int) {
        query = ""
        draft = ""
        section = part
        contents = null
    }

    if (tooLarge) {
        NessieEmptyState(session.docs("readable.tooLarge", "limit" to 128), icon = NessieIconName.Document)
        return
    }
    if (unsupported) return
    NessiePageMargin {
        NessieNotice(session.docs("readable.layoutNote"), title = session.docs("readable.title"))
    }
    NessiePageMargin {
        NessieSearchField(draft, { draft = it.take(300) }, placeholder = session.docs("readable.searchLabel"),
            onSubmit = {
                query = draft.trim()
                searchPage = 0
                section = 0
                contents = null
            })
    }
    if (failed) {
        NessieErrorState(
            session.docs("readable.loadFailed"), layout = NessieStateLayout.Inline, onRetry = { revision++ },
        )
    }
    val read = contents
    if (read == null) {
        if (!failed) NessieSpinner()
        return
    }
    val status = read.text("status")
    val parts = read.rows("sections")
    val total = read.optInt("totalSections", 0)
    if (status == "queued" || status == "processing") {
        NessiePageMargin { NessieNotice(session.docs("readable.preparing")) }
    }
    if (status == "failed") {
        NessiePageMargin {
            NessieNotice(session.docs("readable.failed"), tone = NessieTone.Warning) {
                NessieButton(session.docs("readable.retry"), {
                    again = true
                    revision++
                }, variant = NessieButtonVariant.Secondary)
            }
        }
    }
    if (parts.isEmpty() && status == "ready") {
        NessieEmptyState(
            session.docs(if (query.isEmpty()) "readable.noText" else "readable.noMatches"),
            icon = NessieIconName.Document,
        )
    }
    if (query.isEmpty()) {
        parts.forEach { part ->
            NessiePageMargin { DocsBlocks(session, DocsMarkdownReader.read(part.text("text")).blocks) {} }
        }
        if (total > 1) {
            NessiePager(
                page = section + 1, pageCount = total, hasNext = section + 1 < total,
                onPrevious = { open(maxOf(0, section - 1)) }, onNext = { open(section + 1) },
            )
            NessiePageMargin {
                NessieFormField(session.docs("readable.part")) {
                    NessieTextField(
                        jump, { jump = it.filter(Char::isDigit).take(6) }, (section + 1).toString(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                }
            }
            NessiePageMargin {
                NessieButton(session.docs("readable.go"), {
                    val number = jump.toIntOrNull()
                    if (number != null && number in 1..total) {
                        jump = ""
                        open(number - 1)
                    }
                }, variant = NessieButtonVariant.Secondary, fullWidth = true)
            }
        }
        return
    }
    val matches = read.optInt("totalMatches", 0)
    if (matches > 0) {
        NessiePageMargin { NessieNotice(session.docs("readable.matchCount", "count" to matches)) }
    }
    parts.forEach { part ->
        val number = part.optInt("index", 0) + 1
        NessiePageMargin {
            NessieNotice(excerpt(part, query), tone = NessieTone.Neutral) {
                NessieButton(
                    session.docs("readable.openPart", "number" to number), { open(number - 1) },
                    variant = NessieButtonVariant.Secondary,
                )
            }
        }
    }
    val pages = maxOf(1, (matches + 9) / 10)
    if (pages > 1) {
        NessiePager(
            page = searchPage + 1, pageCount = pages, hasNext = searchPage + 1 < pages,
            onPrevious = { searchPage = maxOf(0, searchPage - 1) }, onNext = { searchPage++ },
        )
    }
}

/** The server's excerpt, or the stretch of the part around the words. */
private fun excerpt(part: JSONObject, query: String): String {
    val given = part.text("matchExcerpt")
    if (given.isNotEmpty()) return given
    val text = part.text("text")
    val from = maxOf(0, text.indexOf(query, ignoreCase = true) - 100)
    val to = minOf(text.length, from + 350)
    return (if (from == 0) "" else "…") + text.substring(from, to) + (if (to == text.length) "" else "…")
}
