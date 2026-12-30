package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/** "Worked for 44m 26s": a finished turn, closed to one line, or the turn at work with a clock that runs. */
@Composable
internal fun T3Fold(row: T3Row, model: T3SessionModel) {
    val edge = T3Ink.Border.color
    val agents = row["agents"]
    val opens = row.yes("opens")
    val look = Modifier.padding(bottom = 4.dp).fillMaxWidth().drawBehind {
        drawLine(edge, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
    }
    val showAgents = LocalT3Navigation.current.agents
    Row(look.padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        val line = @Composable {
            Row(Modifier.fillMaxWidth().heightIn(min = if (opens && agents.isEmpty()) 38.5.dp else 44.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val since = row["since"]
                if (since.isNotEmpty()) T3Working(since, row.label, model)
                else T3Text(row.label, weight = FontWeight.Medium, ink = T3Ink.Muted, maxLines = 1, digits = true)
                if (row.run in model.loadingRuns) T3Spinner(13.dp)
                else if (opens) T3Chevron(row.open, 15.dp, sideways = true)
            }
        }
        if (opens) {
            NessiePressable({ model.toggle(row.run, row.id, if (row.open) emptyList() else row.loads) },
                Modifier.weight(1f), NessieFeedback.Fade, isSelected = row.open) { line() }
        } else Box(Modifier.weight(1f)) { line() }
        if (agents.isNotEmpty()) NessiePressable(showAgents, Modifier.heightIn(min = 44.dp), NessieFeedback.Fade,
            contentAlignment = Alignment.Center) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                T3Text(agents, weight = FontWeight.Medium, ink = T3Ink.Muted, maxLines = 1, digits = true)
                T3Chevron(false, 11.dp, sideways = true)
            }
        }
    }
}

@Composable
internal fun T3Spinner(size: Dp = 16.dp, modifier: Modifier = Modifier) {
    CircularProgressIndicator(modifier.size(size), T3Ink.Muted.color, strokeWidth = 1.5.dp)
}

/** "Working for 1m 12s", counted here with words T3's rules prepared a minute ahead. */
@Composable
private fun T3Working(since: String, label: String, model: T3SessionModel) {
    var clock by remember(since) { mutableStateOf<T3Clock?>(null) }
    var words by remember(since) { mutableStateOf(label) }
    LaunchedEffect(since) {
        while (true) {
            val answer = quietly {
                model.ask("working", mapOf("since" to since)) { (it as? JSONObject)?.let(::T3Clock) }
            }
            if (answer != null) clock = answer
            delay(if (answer == null) 5_000 else 50_000)
        }
    }
    LaunchedEffect(since, clock) {
        val says = clock ?: return@LaunchedEffect
        val start = parseTime(since)?.time ?: return@LaunchedEffect
        while (true) {
            val passed = System.currentTimeMillis() - start
            words = says.says.getOrNull((passed / 1_000 - says.from).toInt()) ?: says.says.lastOrNull() ?: label
            delay(1_000 - Math.floorMod(passed, 1_000L))
        }
    }
    T3Text(words, weight = FontWeight.Medium, ink = T3Ink.Muted, maxLines = 1, digits = true)
}

/** Tool calls that belong together, under one line that says what they were. */
@Composable
internal fun T3ToolGroup(row: T3Row, model: T3SessionModel) {
    Column {
        val thought = row["thought"]
        if (thought.isNotEmpty()) NessiePressable({ model.toggle(row.group, row.id) }, Modifier.fillMaxWidth(),
            NessieFeedback.Fade) {
            Row(Modifier.padding(horizontal = 1.75.dp), horizontalArrangement = Arrangement.spacedBy(5.25.dp)) {
                T3RowSymbol("brain")
                T3Text(thought, Modifier.weight(1f).padding(vertical = 1.75.dp), ink = T3Ink.Muted, maxLines = 4)
            }
        }
        NessiePressable({ model.toggle(row.group, row.id) }, Modifier.fillMaxWidth(), NessieFeedback.Fade,
            isSelected = row.open) { T3WorkLine(row, row.open, slot = false) }
    }
}

/**
 * The line of a tool call: its icon, what it did, and a chevron where there is more to read. Calls keep the width of
 * a chevron free; the line of a group ends with the chevron itself.
 */
@Composable
private fun T3WorkLine(row: T3Row, chevron: Boolean?, slot: Boolean = true) {
    val ink = when {
        row.tone == "warning" -> T3Ink.Warning
        row.tone == "danger" -> T3Ink.Rose
        row.failed -> T3Ink.Danger
        else -> T3Ink.Muted
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 28.dp).padding(horizontal = 1.75.dp),
        horizontalArrangement = Arrangement.spacedBy(5.25.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).t3Shimmer(row.live && chevron != true),
            horizontalArrangement = Arrangement.spacedBy(5.25.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.alpha(if (row.failed && row.tone.isEmpty()) 0.4f else 1f)) { T3RowSymbol(row.icon, ink) }
            val wrap = row.yes("notification") || (chevron == true && row.yes("retry"))
            val label = if (chevron == true) row["expandedLabel"].ifEmpty { row.label } else row.label
            T3Text(label, Modifier.weight(1f), ink = if (row.tone.isEmpty()) T3Ink.Muted else ink,
                maxLines = if (wrap) Int.MAX_VALUE else 1,
                weight = if (row.tone.isEmpty()) FontWeight.Normal else FontWeight.Medium)
        }
        if (slot) Box(Modifier.width(14.dp), contentAlignment = Alignment.Center) { chevron?.let { T3Chevron(it) } }
        else chevron?.let { T3Chevron(it) }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun T3WorkRow(row: T3Row, keeps: String, model: T3SessionModel) {
    val openThread = LocalT3Navigation.current.open
    if (row.yes("notification") && row.thread.isNotEmpty()) {
        NessiePressable({ openThread(row.thread) }, Modifier.fillMaxWidth(), NessieFeedback.Fade) {
            T3WorkLine(row, null)
        }
        return
    }
    if (row.text.isNotEmpty() || (row.tone.isNotEmpty() && row.at.isNotEmpty())) {
        T3ErrorLine(row, model.session.copy)
        return
    }
    val clipboard = LocalClipboardManager.current
    var open by rememberSaveable(row.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(1.dp), Alignment.CenterVertically) {
            if (row.yes("opens")) {
                Box(Modifier.weight(1f).combinedClickable(role = Role.Button,
                    onLongClickLabel = model.session.dev("t3Session.copy"),
                    onLongClick = { clipboard.setText(AnnotatedString(row.label)) }) {
                    model.keep(keeps)
                    open = !open
                }) { T3WorkLine(row, open) }
            } else Box(Modifier.weight(1f)) { T3WorkLine(row, null) }
            if (row.thread.isNotEmpty()) NessiePressable({ openThread(row.thread) },
                Modifier.size(24.5.dp, 28.dp), NessieFeedback.Fade, label = model.drawing?.labels?.thread,
                contentAlignment = Alignment.Center) {
                T3Symbol(T3Glyph.ArrowUpRight, 12.dp)
            }
        }
        if (open && row.yes("opens")) T3WorkMore(row, keeps, model)
    }
}

/** Reads what an opened call shows. [ready] says what to draw of it, or that there is nothing. */
@Composable
internal fun T3WorkRead(row: T3Row, keeps: String, model: T3SessionModel,
    ready: @Composable (detail: T3WorkDetail?, failed: Boolean) -> Unit) {
    val item = model.items[row.item]
    var detail by remember(row.id) { mutableStateOf<T3WorkDetail?>(null) }
    var failed by remember(row.id) { mutableStateOf(false) }
    // The same item read again is another object with the same words.
    LaunchedEffect(item?.toString()) {
        val answer = try {
            item?.let { model.work(it) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: PageFailure) {
            null
        } catch (_: DrawingFailure) {
            null
        }
        model.keep(keeps)
        if (answer != null) detail = answer else failed = detail == null
    }
    ready(detail, failed)
}

@Composable
private fun T3WorkMore(
    row: T3Row, keeps: String, model: T3SessionModel,
) = T3WorkRead(row, keeps, model) { shown, failed ->
    when {
        shown != null -> T3WorkBody(shown, model.session)
        failed -> T3Text(model.session.dev("detail.bodyUnavailable"), Modifier.padding(top = 1.75.dp, bottom = 3.5.dp),
            T3Size.Tiny, ink = T3Ink.Muted)
        else -> T3Spinner(16.dp, Modifier.padding(vertical = 6.dp))
    }
}

/** A failure is never cut to one line. */
@Composable
private fun T3ErrorLine(row: T3Row, copy: PageCopy) {
    val ink = if (row.tone == "warning") T3Ink.Warning else T3Ink.Rose
    Column(Modifier.padding(1.75.dp, 3.5.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(5.25.dp)) {
            Box(Modifier.width(21.dp).padding(top = 2.dp), contentAlignment = Alignment.Center) {
                T3Symbol(T3Glyph.ExclamationmarkCircle, 14.dp, ink)
            }
            T3Text(row.label, Modifier.weight(1f), weight = FontWeight.Medium, ink = ink)
            if (row.at.isNotEmpty()) T3Text(t3Moment(row.at, copy), size = T3Size.Small, ink = T3Ink.Muted,
                digits = true)
        }
        if (row.text.isNotEmpty()) SelectionContainer {
            T3Text(row.text, Modifier.padding(start = 24.5.dp))
        }
    }
}

/** What a tool was given and what it gave back. */
@Composable
private fun T3WorkBody(detail: T3WorkDetail, session: PageSession) {
    val dark = LocalT3Dark.current
    val muted = T3Ink.Muted.color
    val prose = detail.prose.isNotEmpty()
    SelectionContainer {
        Column(Modifier.fillMaxWidth().padding(start = if (prose) 24.5.dp else 0.dp,
            top = if (prose) 3.5.dp else 1.75.dp, bottom = 3.5.dp).heightIn(max = 210.dp)
            .verticalScroll(rememberScrollState()).padding(end = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (prose) T3Markdown(session, detail.prose, detail.paths, ink = T3Ink.Muted)
            if (detail.command.isNotEmpty()) {
                val words = remember(detail.command, dark) { t3Highlight(detail.command, "bash", dark) }
                T3Text(words, size = T3Size.Tiny, mono = true)
            }
            for ((name, value) in detail.args) T3Text(buildAnnotatedString {
                if (name.isNotEmpty()) withStyle(SpanStyle(muted)) { append("$name ") }
                append(value)
            }, size = T3Size.Tiny, mono = true)
            if (detail.output.isNotEmpty()) T3Text(detail.output, size = T3Size.Tiny, ink = T3Ink.Muted, mono = true)
            detail.exit?.let { T3Text("exit $it", size = T3Size.Tiny, ink = T3Ink.Danger, mono = true) }
        }
    }
}

/** An agent this session started, with how it stands. Its own session opens from here. */
@Composable
internal fun T3Subagent(row: T3Row, inSheet: Boolean = false) {
    val openThread = LocalT3Navigation.current.open
    val ink = when (row.tone) {
        "working" -> T3Ink.Sky
        "completed" -> T3Ink.Emerald
        "failed" -> T3Ink.Rose
        else -> T3Ink.Muted
    }
    NessiePressable({ openThread(row.thread) }, Modifier.fillMaxWidth(), NessieFeedback.Fade,
        enabled = row.thread.isNotEmpty()) {
        if (inSheet) T3AgentCard(row, ink) else Row(Modifier.fillMaxWidth().heightIn(min = 28.dp).padding(horizontal = 1.75.dp),
            horizontalArrangement = Arrangement.spacedBy(5.25.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(21.dp), contentAlignment = Alignment.Center) {
                T3ProviderIcon(T3Mark(row["driver"]))
            }
            T3Text(row.label, Modifier.weight(1f), weight = FontWeight.Medium, maxLines = 1)
            if (row["elapsed"].isNotEmpty()) T3Text(row["elapsed"], size = T3Size.Small, ink = T3Ink.Muted,
                maxLines = 1, digits = true)
            T3Text(row["status"], size = T3Size.Small, ink = T3Ink.Muted, maxLines = 1)
            Box(Modifier.size(7.dp).background(ink.color, CircleShape))
        }
    }
}

@Composable
internal fun T3Agents(model: T3SessionModel) {
    LazyColumn(Modifier.fillMaxWidth()) {
        items(model.drawing?.agentRows.orEmpty(), key = { it.id }) { row ->
            T3Subagent(row, inSheet = true)
        }
    }
}

@Composable
private fun T3AgentCard(row: T3Row, ink: T3Ink) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 17.5.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp)) {
        Box(Modifier.padding(top = 3.dp).size(16.dp).background(ink.color.copy(alpha = 0.12f), CircleShape),
            contentAlignment = Alignment.Center) {
            Box(Modifier.size(8.dp).background(ink.color, CircleShape))
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            T3Text(row.label, size = T3Size.Body, weight = FontWeight.Medium, maxLines = 2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                T3Text(row["status"], size = T3Size.Small, weight = FontWeight.Medium, ink = ink, maxLines = 1)
                if (row["elapsed"].isNotEmpty()) T3Text(row["elapsed"], size = T3Size.Small, ink = T3Ink.Muted,
                    maxLines = 1, digits = true)
                if (row["machine"].isNotEmpty()) T3Text(row["machine"], size = T3Size.Small, ink = T3Ink.Muted,
                    maxLines = 1)
            }
            if (row["summary"].isNotEmpty()) T3Text(row["summary"], size = T3Size.Small, ink = T3Ink.Muted,
                maxLines = 3)
        }
        if (row.thread.isNotEmpty()) Box(Modifier.padding(top = 5.dp)) { T3Chevron(false, sideways = true) }
    }
}

private val dividerGlyphs = mapOf(
    "compaction" to T3Glyph.ArrowDownRightAndArrowUpLeft, "handoff" to T3Glyph.ArrowLeftArrowRight,
    "moved" to T3Glyph.ArrowUpRight, "failed" to T3Glyph.ExclamationmarkCircle,
)

/** Where the session changed hands, or its history was made shorter. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun T3Divider(row: T3Row) {
    val ink = if (row.failed) T3Ink.Failure else T3Ink.Muted
    Row(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 8.dp).semantics(mergeDescendants = true) { },
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(1.dp).t3Fill(T3Ink.Border))
        Column(Modifier.t3Between(), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.t3Shimmer(row.live), horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                T3Symbol(dividerGlyphs[row.icon] ?: T3Glyph.CircleDashed, 12.dp, ink)
                T3Text(row.label, Modifier.weight(1f, fill = false), T3Size.Small, FontWeight.Medium, ink,
                    align = TextAlign.Center)
            }
            row.to?.let { to ->
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    itemVerticalAlignment = Alignment.CenterVertically) {
                    row.from.forEachIndexed { index, mark -> T3End(mark, comma = index < row.from.lastIndex) }
                    T3Symbol(T3Glyph.ArrowRight, 12.dp)
                    T3End(to, comma = false)
                }
            }
        }
        Box(Modifier.weight(1f).height(1.dp).t3Fill(T3Ink.Border))
    }
}

/** Leaves room for a short line at each side; what the words do not need goes to the lines. */
private fun Modifier.t3Between(): Modifier = layout { measurable, limits ->
    val most = (limits.maxWidth - 56.dp.roundToPx()).coerceAtLeast(0)
    val words = measurable.measure(limits.copy(minWidth = 0, maxWidth = most))
    layout(words.width, words.height) { words.placeRelative(0, 0) }
}

@Composable
private fun T3End(mark: T3Mark, comma: Boolean) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        T3ProviderIcon(mark, size = 14.dp)
        T3Text(mark.name.ifEmpty { mark.label } + if (comma) "," else "", size = T3Size.Small, ink = T3Ink.Muted,
            maxLines = 1)
    }
}
