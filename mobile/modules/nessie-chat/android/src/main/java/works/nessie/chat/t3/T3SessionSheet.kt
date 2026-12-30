package works.nessie.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/** The sheet T3's app puts its pickers and tools on. [content] is given what slides it away. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun T3Sheet(model: T3SessionModel, close: () -> Unit, content: @Composable ColumnScope.(() -> Unit) -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val done: () -> Unit = {
        model.scope.launch { sheet.hide() }.invokeOnCompletion { close() }
    }
    ModalBottomSheet(close, sheetState = sheet, containerColor = T3Ink.Screen.color, tonalElevation = 0.dp,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp), dragHandle = {
            Box(Modifier.padding(vertical = 8.dp).size(32.dp, 4.dp)
                .background(T3Ink.Foreground.color.copy(alpha = 0.3f), CircleShape))
        }) { content(done) }
}

/** What a session's tools open, on the sheet T3 gives its files: a bold title with what it is about, and Close. */
@Composable
internal fun T3SessionSheet(model: T3SessionModel, kind: String, close: () -> Unit) = T3Sheet(model, close) { done ->
    val session = model.session
    var computer by remember { mutableStateOf<JSONObject?>(null) }
    val title = when (kind) {
        "agents" -> model.drawing?.labels?.agentList.orEmpty()
        "computers" -> computer?.text("label") ?: session.dev("sections.computers")
        else -> session.dev("t3Session.drawers.$kind")
    }
    val environment = model.detail?.text("environmentId").orEmpty()
    val inT3: (() -> Unit)? = if (environment.isBlank()) null else ({
        val id = segment(model.thread).replace(".", "%2E")
        session.follow("https://app.t3.codes/threads/${segment(environment)}/$id")
    })
    Row(Modifier.fillMaxWidth().padding(start = 17.5.dp, end = 8.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (computer != null) NessiePressable({ computer = null }, Modifier.size(44.dp), NessieFeedback.Fade,
            label = session.dev("t3Session.back"), contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.ArrowLeft, 20.dp, T3Ink.Foreground)
        }
        Column(Modifier.weight(1f)) {
            T3Text(title, Modifier.semantics { heading() }, T3Size.Title,
                FontWeight.Bold, maxLines = 1)
            val subject = t3Subject(model, kind)
            if (subject.isNotEmpty()) T3Text(subject, size = T3Size.Small, ink = T3Ink.Muted, maxLines = 1)
        }
        NessiePressable(done, Modifier.size(48.dp).clip(CircleShape), NessieFeedback.Fade,
            label = session.copy("Close"), contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.Xmark, 22.dp, T3Ink.Foreground)
        }
    }
    if (kind == "terminal") {
        Column(Modifier.navigationBarsPadding().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp)
            .clip(RoundedCornerShape(16.dp)).background(T3Ink.Grouped.color)) {
            T3SheetLine(T3Glyph.Desktopcomputer, session.dev("t3Session.drawers.openComputer"), T3Glyph.ChevronRight) {
                close()
                session.open("/dev/computers/${segment(model.machine)}?view=sessions")
            }
            inT3?.let { T3SheetLine(T3Glyph.Terminal, session.dev("ticket.openInT3"), T3Glyph.ArrowUpRight, it) }
        }
    } else {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.7f).imePadding().navigationBarsPadding()) {
            when (kind) {
                "agents" -> T3Agents(model)
                "computers" -> T3Computers(model, computer, choose = { computer = it }, close = close)
                else -> T3Inspection(model, kind == "branches", inT3)
            }
        }
    }
}

private fun t3Subject(model: T3SessionModel, kind: String): String {
    val session = model.session
    val count = model.row.optInt("pullRequestCount")
    return when (kind) {
        "agents" -> model.title
        "computers" -> ""
        "terminal" -> model.detail?.text("machineLabel").orEmpty()
        "branches" -> devDetails(
            model.row.text("branch").ifEmpty { session.dev("t3Session.drawers.defaultBranch") },
            if (count > 0) session.devCount("t3Session.drawers.prCount", count) else "")
        else -> model.row.text("projectTitle")
    }
}

@Composable
private fun T3SheetLine(glyph: T3Glyph, words: String, end: T3Glyph, press: () -> Unit) {
    NessiePressable(press, Modifier.fillMaxWidth(), NessieFeedback.Fade) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            T3Symbol(glyph, 20.dp)
            T3Text(words, Modifier.weight(1f), T3Size.Body)
            T3Symbol(end, 14.dp, T3Ink.Tertiary)
        }
    }
}

/** How many of a file's changed lines come at first. */
private const val LINES = 200

/** What T3 Code on the computer answers about a session's files or its [changes]. */
@Composable
private fun T3Inspection(model: T3SessionModel, changes: Boolean, inT3: (() -> Unit)?) {
    val session = model.session
    var files by remember { mutableStateOf<List<T3FileLine>?>(null) }
    var changed by remember { mutableStateOf<List<T3ChangedFile>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    /** Unfolded folders, or opened files with how many of their lines are shown. */
    var open by remember { mutableStateOf(emptyMap<String, Int>()) }
    var find by remember { mutableStateOf("") }
    val toggle = { id: String -> open = if (id in open) open - id else open + (id to LINES) }
    suspend fun draw(written: Map<String, String> = emptyMap()) = if (changes) {
        model.ask("changes", mapOf("open" to JSONObject(open)), written = written) {
            (it as? JSONArray)?.rows()?.map(::T3ChangedFile)
        }?.let { changed = it }
    } else {
        model.ask("files", mapOf("open" to JSONArray(open.keys), "find" to find), written = written) {
            (it as? JSONArray)?.rows()?.map(::T3FileLine)
        }?.let { files = it }
    }
    // The computer lists the files of a session that has a folder of its own.
    val folder = model.detail?.obj("thread")?.text("worktreePath").orEmpty()
    val listed = model.bridgeReady && model.currentRead && (changes || folder.isNotBlank())
    LaunchedEffect(attempt, listed) {
        if (!listed || files != null || changed != null) return@LaunchedEffect
        failed = false
        failed = quietly {
            val body = cardJson("kind" to if (changes) "diff" else "workspace")
            val answer = session.post(model.path + "/inspect", body)
            val result = answer.obj("result")
            draw(if (changes) mapOf("diff" to JSONObject.quote(
                (answer.opt("result") as? String) ?: result.text("diff")))
            else mapOf("entries" to (result.optJSONArray("entries") ?: JSONArray()).toString()))
        } == null
    }
    LaunchedEffect(open, find) { if (files != null || changed != null) quietly { draw() } }
    val none = session.dev(if (changes) "t3Session.drawers.emptyDiff" else "t3Session.drawers.noFiles")
    val lines = files
    val altered = changed
    when {
        failed -> T3SheetSays(session.dev("t3Session.drawers.loadFailed"), session, inT3) { attempt += 1 }
        !listed && lines == null && altered == null || altered?.isEmpty() == true -> T3SheetSays(none, session, inT3)
        lines != null -> Column(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f).fillMaxWidth()) {
                if (lines.isEmpty()) item { T3SheetSays(none, session, null) }
                items(lines, key = { it.id }) { T3FileRow(it, find.isBlank()) { toggle(it.id) } }
            }
            T3SearchField(find, session.copy("Search"), Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                clear = session.copy("Clear")) { find = it }
        }
        altered != null -> LazyColumn(Modifier.fillMaxSize()) {
            items(altered, key = { it.id }) { file ->
                T3ChangeRow(file, { toggle(file.id) }) {
                    open = open + (file.id to (open[file.id] ?: LINES) + LINES * 2)
                }
            }
        }
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { T3Spinner(24.dp) }
    }
}

@Composable
internal fun T3SheetSays(words: String, session: PageSession, inT3: (() -> Unit)?, again: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 17.5.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp)) {
        T3Text(words, ink = T3Ink.Muted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            again?.let { T3Pill(session.dev("monitor.retry"), it) }
            inT3?.let { T3Pill(session.dev("ticket.openInT3"), it) }
        }
    }
}

@Composable
private fun T3Pill(words: String, press: () -> Unit) {
    NessiePressable(press, Modifier.clip(CircleShape).background(T3Ink.Grouped.color), NessieFeedback.Fade) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), contentAlignment = Alignment.Center) {
            T3Text(words, weight = FontWeight.Medium)
        }
    }
}

@Composable
private fun T3FileIcon(name: String) {
    val context = LocalContext.current.applicationContext
    Box(Modifier.size(17.dp)) { T3FileIcons.painter(context, name)?.let { Image(it, null, Modifier.fillMaxSize()) } }
}

/** Only a folder is pressed. */
@Composable
private fun T3FileRow(line: T3FileLine, folds: Boolean, press: () -> Unit) {
    val words = @Composable {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = (15 + line.depth * 18).dp, end = 15.dp),
            Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
            Box(Modifier.width(12.dp)) { line.open?.let { T3Chevron(it, 12.dp, sideways = true) } }
            if (line.icon.isEmpty()) T3Symbol(T3Glyph.Folder, 17.dp, T3Ink.Tertiary) else T3FileIcon(line.icon)
            T3Text(line.name, Modifier.weight(1f), weight = FontWeight.Medium,
                ink = if (line.ignored) T3Ink.Tertiary else T3Ink.Foreground, maxLines = 1)
        }
    }
    if (line.open == null || !folds) words()
    else NessiePressable(press, Modifier.fillMaxWidth(), NessieFeedback.Fade) { words() }
}

@Composable
private fun T3ChangeRow(file: T3ChangedFile, press: () -> Unit, more: () -> Unit) = Column {
    NessiePressable(press, Modifier.fillMaxWidth(), NessieFeedback.Fade) {
        Row(Modifier.fillMaxWidth().heightIn(min = 50.dp).padding(horizontal = 15.dp), Arrangement.spacedBy(7.dp),
            Alignment.CenterVertically) {
            T3Chevron(file.lines != null, 12.dp, sideways = true)
            T3FileIcon(file.icon)
            Column(Modifier.weight(1f)) {
                T3Text(file.name, weight = FontWeight.Medium, maxLines = 1)
                if (file.folder.isNotEmpty()) T3Text(file.folder, size = T3Size.Tiny, ink = T3Ink.Muted, maxLines = 1)
            }
            if (file.added > 0) T3Text("+${file.added}", size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.Emerald, digits = true)
            if (file.removed > 0) T3Text("−${file.removed}", size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.Rose, digits = true)
        }
    }
    val lines = file.lines
    if (!lines.isNullOrEmpty()) T3ChangeLines(lines)
    if (file.more.isNotEmpty()) NessiePressable(more, Modifier.fillMaxWidth(), NessieFeedback.Fade) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 15.dp), contentAlignment = Alignment.CenterStart) {
            T3Text(file.more, ink = T3Ink.Muted)
        }
    }
}

/** The changed lines of one file. They keep their length and scroll sideways together. */
@Composable
private fun T3ChangeLines(lines: List<T3ChangedFile.Line>) = SelectionContainer {
    Column(Modifier.fillMaxWidth().background(T3Ink.Code.color).horizontalScroll(rememberScrollState())
        .padding(vertical = 6.dp).width(IntrinsicSize.Max)) {
        for (line in lines) {
            val ink = when (line.kind) {
                "added" -> T3Ink.Emerald
                "removed" -> T3Ink.Rose
                else -> null
            }
            val ground = if (ink == null) Modifier else Modifier.background(ink.color.copy(alpha = 0.13f))
            Row(Modifier.fillMaxWidth().then(ground).padding(end = 16.dp), Arrangement.spacedBy(8.dp)) {
                T3Text(line.at?.toString() ?: "⋯", Modifier.width(t3Scaled(42.dp)), T3Size.Tiny, ink = T3Ink.Tertiary,
                    mono = true, maxLines = 1, align = TextAlign.End)
                T3Text(line.text.ifEmpty { " " }, size = T3Size.Tiny, mono = true, maxLines = 1,
                    ink = if (ink == null) T3Ink.Muted else T3Ink.Foreground)
            }
        }
    }
}
