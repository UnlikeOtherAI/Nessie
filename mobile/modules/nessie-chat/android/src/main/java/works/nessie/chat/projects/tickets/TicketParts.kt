package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The twelve colours a label, a ticket type or a field option may wear (`LABEL_PALETTE`). Data, not a tone. */
internal object TicketColour {
    val palette = listOf(
        "grey" to "#6b7280", "red" to "#ef4444", "orange" to "#f97316", "amber" to "#f59e0b",
        "yellow" to "#eab308", "green" to "#22c55e", "teal" to "#14b8a6", "blue" to "#3b82f6",
        "indigo" to "#6366f1", "violet" to "#8b5cf6", "pink" to "#ec4899", "brown" to "#a16207",
    )

    /** `#rrggbb` in lower case, the one form the server accepts; null for anything else. */
    fun normalised(typed: String): String? {
        val text = typed.trim().lowercase().let { if (it.startsWith("#")) it else "#$it" }
        val digits = text.drop(1)
        return text.takeIf { digits.length == 6 && digits.all { it.isDigit() || it in 'a'..'f' } }
    }

    fun colour(hex: String): Color {
        val value = normalised(hex)?.drop(1)?.toLongOrNull(16) ?: 0x6b7280L
        return Color(((value shr 16) and 0xff).toInt(), ((value shr 8) and 0xff).toInt(), (value and 0xff).toInt())
    }
}

/** A small disc in a record's own colour: a label's, a type's, a field option's. */
@Composable
internal fun TicketColourDot(hex: String) {
    Box(Modifier.size(NessieSize.dot).background(TicketColour.colour(hex), CircleShape))
}

/** The tone a field option wears, as the library's tones name it. */
internal fun ticketTone(raw: String): NessieTone? = when (raw) {
    "accent" -> NessieTone.Accent
    "danger" -> NessieTone.Danger
    "info" -> NessieTone.Info
    "muted", "outline" -> NessieTone.Neutral
    "success" -> NessieTone.Success
    "warning" -> NessieTone.Warning
    else -> null
}

/** One option of a multiple choice field, drawn with its tone. */
@Composable
internal fun TicketOptionMark(option: JSONObject) {
    val tone = ticketTone(option.text("tone"))
    if (tone != null) NessieDot(tone = tone) else TicketColourDot("#6b7280")
}

/** A read that failed: said where its section stands, with the way to try again. */
@Composable
internal fun TicketFailure(message: String, retry: () -> Unit) {
    NessieErrorState(message, onRetry = retry, layout = NessieStateLayout.Inline)
}

/** The picture of a file, by what it holds. */
internal fun ticketFileIcon(mime: String, name: String): NessieIconName {
    val type = mime.substringBefore('/').lowercase()
    val leaf = name.substringAfterLast('.', "").lowercase()
    return when {
        type == "image" -> NessieIconName.FileImage
        type == "video" || leaf in setOf("mp4", "mov", "mkv", "webm") -> NessieIconName.FileVideo
        type == "audio" || leaf in setOf("mp3", "m4a", "wav", "ogg") -> NessieIconName.FileAudio
        leaf in setOf("zip", "tar", "gz", "7z", "rar") -> NessieIconName.FileArchive
        leaf in setOf("xlsx", "xls", "csv", "ods") -> NessieIconName.FileSpreadsheet
        leaf in setOf("js", "ts", "kt", "swift", "py", "json", "html", "css") -> NessieIconName.FileCode
        type == "text" || leaf in setOf("pdf", "doc", "docx", "odt", "rtf", "md") -> NessieIconName.FileText
        else -> NessieIconName.File
    }
}

/** A file's size in the reader's words. */
@Composable
internal fun ticketFileSize(context: android.content.Context, bytes: Long): String =
    android.text.format.Formatter.formatShortFileSize(context, bytes)

/**
 * A row that starts with a mark and shows a check when chosen, built from the library's row anatomy
 * for the pickers whose options carry a colour or a tone of their own.
 */
@Composable
internal fun TicketMarkRow(
    title: String, selected: Boolean, onClick: () -> Unit, lockReason: String? = null, mark: @Composable () -> Unit,
) {
    NessiePressable(onClick, isSelected = selected, enabled = lockReason == null) {
        NessieRowLayout(
            leading = { mark() },
            trailing = { if (selected) NessieSelectionMark(NessieChoiceKind.Multiple, isOn = true) },
        ) {
            NessieText(title)
            if (lockReason != null) {
                NessieText(lockReason, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
        }
    }
}

/** Stored Markdown as it reads: the document reader's headings, lists, tables, code, links and pictures. */
@Composable
internal fun TicketMarkdown(store: TicketStore, markdown: String) {
    val links = LocalUriHandler.current
    InlinePictures(store.session, markdown) { words ->
        val blocks = remember(words) { DocsMarkdownReader.read(words).blocks }
        DocsBlocks(store.session, blocks) { destination ->
            when (destination) {
                is DocsDestination.External ->
                    if (!store.session.follow(destination.href)) links.openUri(destination.href)
                is DocsDestination.Address -> store.onOpenRoute?.invoke(destination.path)
                // Only a document's own wiki link asks for a new page, and a ticket holds none.
                is DocsDestination.CreatePage -> Unit
            }
        }
    }
}

/** Where an eval's link may lead: a path inside Nessie or a web address, the server's own rule. */
internal object TicketEvalRule {
    fun valid(value: String): Boolean {
        if (value.isEmpty() || value.length > 2000 || value.any { it.isWhitespace() || it.code == 127 }) return false
        if (value.startsWith("/")) return !value.startsWith("//") && !value.startsWith("/\\")
        val uri = runCatching { Uri.parse(value) }.getOrNull() ?: return false
        return uri.scheme?.lowercase() in setOf("https", "http") && !uri.host.isNullOrEmpty()
    }

    /** A path inside Nessie opens in the app; anything else is a web address. */
    fun isPath(value: String): Boolean = value.startsWith("/") && valid(value)
}

/** Search the team's tickets, optionally restricted to a board or ticket role. */
@Composable
internal fun TicketSearchResults(
    session: PageSession, filter: String, exclude: Set<String>, selectingEpic: Boolean = false,
    pick: (JSONObject) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    NessiePageMargin {
        NessieSearchField(text, { text = it }, placeholder = session.proj("ticketPicker.search"))
    }
    TicketSearchRows(session, filter, text, exclude) { ticket ->
        val closed = selectingEpic && TicketBoardModel.isArchived(ticket)
        val status = if (closed) session.ticket("taskHierarchy.parentClosed")
            else session.projStatusLabel(ticket.text("status"))
        NessieListRow(
            session.projTicketTitle(ticket),
            subtitle = projDetails(ticket.text("key"), status, session.projTypeName(ticket.obj("type"))),
            leading = projTicketMark(ticket),
            onClick = if (closed) null else ({ pick(ticket) }),
        )
    }
}

/** A tap during the debounce must never pick a row from a previous epic or dependency search. */
@Composable
internal fun TicketSearchRows(
    session: PageSession, filter: String, text: String, exclude: Set<String>,
    includeColumn: Boolean = false,
    row: @Composable (JSONObject) -> Unit,
) {
    val query = projTicketSearchText(text)
    if (query == null && (filter.isEmpty() || text.isNotBlank())) {
        NessieEmptyState(session.proj("ticketPicker.typeToSearch"), icon = NessieIconName.Search)
        return
    }
    var retries by remember { mutableIntStateOf(0) }
    var found by remember(filter, text, retries, includeColumn) { mutableStateOf<List<JSONObject>?>(null) }
    var failed by remember(filter, text, retries, includeColumn) { mutableStateOf(false) }
    LaunchedEffect(filter, text, retries, includeColumn) {
        if (query != null) delay(250)
        try {
            val base = "/api/v1/tasks/search?limit=25" + if (filter.isEmpty()) "" else "&$filter"
            val uri = Uri.parse(base).buildUpon().apply {
                if (includeColumn) appendQueryParameter("includeColumn", "true")
                query?.let { appendQueryParameter("query", it) }
            }.build()
            found = session.projRows(uri.toString())
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = session.active()
        }
    }
    val tickets = found?.filter { it.id !in exclude }
    when {
        failed -> TicketFailure(session.proj("ticketPicker.error")) { retries++ }
        tickets == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        tickets.isEmpty() -> NessieEmptyState(session.proj("taskDependencies.noMatches"), icon = NessieIconName.Search)
        else -> NessieSection {
            tickets.forEach { ticket -> row(ticket) }
        }
    }
}

/** An empty label list still needs a search field so the first label can be made. */
internal class TicketOptionSearch(query: String, names: List<String>, canCreate: Boolean) {
    val needle = query.trim()
    val showSearch = canCreate || names.isNotEmpty() || needle.isNotEmpty()
    val offerCreate = canCreate && needle.isNotEmpty() && names.none { it.equals(needle, ignoreCase = true) }

    fun matches(name: String): Boolean = name.contains(needle, ignoreCase = true)
}

/**
 * A search over a board's vocabulary with several choices. `create` makes a new option with a typed
 * name nobody wears yet; `mark` draws what an option stands out by.
 */
@Composable
internal fun TicketOptionResults(
    session: PageSession, actions: PageActions, options: List<JSONObject>, chosen: Set<String>,
    toggle: (String) -> Unit, emptyTitle: String,
    create: (suspend (String) -> Unit)? = null,
    lockReason: (JSONObject) -> String? = { null },
    mark: @Composable (JSONObject) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val search = TicketOptionSearch(query, options.map { it.directoryName }, create != null)
    if (!search.showSearch) {
        NessieEmptyState(emptyTitle, icon = NessieIconName.Bookmark)
        return
    }
    NessiePageMargin {
        NessieSearchField(query, { query = it }, placeholder = create?.let { session.ticket("taskLabels.add") })
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    NessieSection {
        if (search.offerCreate && create != null && actions.busy == null) {
            NessieListRow(
                session.ticket("taskLabels.create", "name" to search.needle),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            ) {
                actions.submit("ticket-label", session.ticket("taskLabels.createError")) {
                    create(search.needle)
                }
            }
        }
        options.filter { search.matches(it.directoryName) }.forEach { option ->
            TicketMarkRow(
                option.directoryName, option.id in chosen, { toggle(option.id) }, lockReason(option),
            ) { mark(option) }
        }
    }
}

/** The palette, one tap each, and any other colour below it, saved once it is the one wanted. */
@Composable
internal fun TicketColourResults(session: PageSession, current: String, choose: (String) -> Unit) {
    var picked by remember { mutableStateOf<String?>(null) }
    NessieSection {
        TicketColour.palette.forEach { (id, value) ->
            TicketMarkRow(session.ticket("common.colourNames.$id"), value == current.lowercase(), { choose(value) }) {
                TicketColourDot(value)
            }
        }
    }
    NessiePageMargin {
        NessieColorPicker(session.ticket("common.hexColour"), picked ?: current, { picked = it })
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"), { picked?.let(choose) },
            variant = NessieButtonVariant.Secondary, fullWidth = true, enabled = picked != null,
        )
    }
}
