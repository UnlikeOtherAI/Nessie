package works.nessie.chat

import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable
import java.text.DateFormat

/** One line of a session. There is one view for each kind of row T3's rules name. */
@Composable
internal fun T3RowView(row: T3Row, labels: T3Labels, model: T3SessionModel, openThread: (String) -> Unit) {
    when (row.kind) {
        "user" -> T3UserMessage(row, labels, model)
        "agent" -> T3AgentMessage(row, labels, model, openThread)
        "assistant" -> T3Reply(row, labels, model)
        "fold" -> T3Fold(row, model)
        "tools" -> T3ToolGroup(row, model)
        "work" -> T3WorkRow(row, model)
        "subagent" -> T3Subagent(row, openThread)
        "more" -> NessiePressable({ model.toggle(row.group, row.id) },
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 32.dp), NessieFeedback.Fade) {
            T3Text(row.label, size = T3Size.Small, weight = FontWeight.Medium, ink = T3Ink.Muted)
        }
        "plan" -> Column(Modifier.padding(vertical = 8.dp).fillMaxWidth()
            .background(T3Ink.Card.color, RoundedCornerShape(16.dp))
            .border(1.dp, T3Ink.Border.color, RoundedCornerShape(16.dp)).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            T3Text(model.session.dev("t3Session.items.plan"), size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.Muted)
            T3Markdown(model.session, row.text, row.paths)
        }
        "divider" -> T3Divider(row)
        "thinking" -> Row(Modifier.heightIn(min = 28.dp).t3Shimmer(true),
            horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            T3RowSymbol("brain")
            T3Text(row.label, ink = T3Ink.Muted)
        }
    }
}

/** A person's words: a grey bubble at the right, with the time and a copy button under the last of them. */
@Composable
private fun T3UserMessage(row: T3Row, labels: T3Labels, model: T3SessionModel) {
    val grouped = row.yes("grouped")
    Column(Modifier.fillMaxWidth().padding(top = if (row["above"].isEmpty()) 0.dp else 8.dp,
        bottom = if (grouped) 4.dp else 8.dp), horizontalAlignment = Alignment.End) {
        if (row["above"].isNotEmpty()) T3Text(row["above"], Modifier.padding(bottom = 4.dp), T3Size.Tiny,
            FontWeight.Medium, T3Ink.Muted)
        // A bubble is as wide as its words, and never wider than 85% of the conversation.
        Box(Modifier.fillMaxWidth(0.85f).wrapContentWidth(Alignment.End)) { T3Bubble(row, labels, model) }
        if (row["note"].isNotEmpty()) T3Text(row["note"], Modifier.padding(top = 4.dp), T3Size.Small,
            ink = T3Ink.Muted)
        if (!grouped) Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (row["problem"].isNotEmpty()) T3Text(row["problem"], size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.Danger)
            if (row["badge"].isNotEmpty()) T3Text(row["badge"], size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.Muted)
            T3Moment(row.at, model.session.copy)
            T3CopyButton(row.text, labels)
        }
    }
}

@Composable
private fun T3Bubble(row: T3Row, labels: T3Labels, model: T3SessionModel) {
    var whole by rememberSaveable(row.id) { mutableStateOf(false) }
    var height by remember(row.text) { mutableIntStateOf(0) }
    val unit = with(LocalDensity.current) { t3Scaled(1.dp).toPx() }
    // T3 folds a message that would fill most of the screen.
    val folds = height >= 352 * unit
    Column(Modifier.background(T3Ink.Bubble.color, RoundedCornerShape(20.dp))
        .padding(horizontal = 14.dp, vertical = 10.dp), horizontalAlignment = Alignment.End) {
        for (file in row.files) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            T3Symbol(T3Glyph.Doc, 13.dp, T3Ink.BubbleMuted)
            T3Text(file, weight = FontWeight.Medium, ink = T3Ink.BubbleMuted, maxLines = 1)
        }
        if (row.text.isEmpty()) return@Column
        val fold = if (folds && !whole) Modifier.heightIn(max = t3Scaled(176.dp)).clipToBounds().t3FadeFoot()
            else Modifier
        Box(fold) {
            Box(Modifier.wrapContentHeight(Alignment.Top, unbounded = true).onSizeChanged {
                height = maxOf(height, it.height)
            }) { T3Markdown(model.session, row.text, row.paths, Modifier, T3Ink.BubbleInk) }
        }
        if (folds) NessiePressable({ model.keep(row.id); whole = !whole },
            Modifier.offset(y = 10.dp).heightIn(min = 44.dp), NessieFeedback.Fade) {
            T3Text(if (whole) labels.less else labels.more, size = T3Size.Small, weight = FontWeight.Medium,
                ink = T3Ink.BubbleMuted)
        }
    }
}

private fun Modifier.t3FadeFoot(): Modifier =
    graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), size.height - 28.dp.toPx(),
            size.height), blendMode = BlendMode.DstIn)
    }

/** The reply that ends a turn has a footer: copy, share, read aloud and when it was finished. */
@Composable
private fun T3Reply(row: T3Row, labels: T3Labels, model: T3SessionModel) {
    val done = row.yes("done")
    Column(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, bottom = if (done) 20.dp else 4.dp)) {
        T3Markdown(model.session, row.text, row.paths)
        if (done) Row(Modifier.padding(top = 4.dp), Arrangement.spacedBy(3.5.dp),
            verticalAlignment = Alignment.CenterVertically) {
            val context = LocalContext.current
            T3CopyButton(row.text, labels)
            T3FooterButton(T3Glyph.SquareAndArrowUp, labels.share) { t3Share(context, row.text) }
            val speaking = T3Speaker.speaking == row.text
            T3FooterButton(if (speaking) T3Glyph.StopFill else T3Glyph.SpeakerWave2,
                if (speaking) labels.quiet else labels.speak) {
                T3Speaker.toggle(context, row.text, model.session.copy.locale)
            }
            Box(Modifier.padding(start = 3.5.dp)) { T3Moment(row.at, model.session.copy) }
        }
    }
}

private fun t3Share(context: Context, text: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

/** The app's clock; a day other than today comes with its date. */
@Composable
private fun T3Moment(raw: String, copy: PageCopy) {
    val words = remember(raw, copy) { t3Moment(raw, copy) }
    if (words.isNotEmpty()) T3Text(words, size = T3Size.Small, weight = FontWeight.Medium, ink = T3Ink.Muted,
        digits = true)
}

internal fun t3Moment(raw: String, copy: PageCopy): String {
    val date = parseTime(raw) ?: return ""
    if (DateUtils.isToday(date.time)) return copy.clock(raw)
    return DateFormat.getDateInstance(DateFormat.SHORT, copy.locale).format(date) + " " + copy.clock(raw)
}

@Composable
private fun T3FooterButton(glyph: T3Glyph, label: String, press: () -> Unit) {
    NessiePressable(press, Modifier.size(28.dp), NessieFeedback.Fade, label = label,
        contentAlignment = Alignment.Center) { T3Symbol(glyph, 13.dp) }
}

@Composable
internal fun T3CopyButton(text: String, labels: T3Labels) {
    if (text.isEmpty()) return
    val clipboard = LocalClipboardManager.current
    var copied by remember(text) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500)
            copied = false
        }
    }
    T3FooterButton(if (copied) T3Glyph.Checkmark else T3Glyph.DocOnDoc,
        if (copied) labels.copied else labels.copy) {
        clipboard.setText(AnnotatedString(text))
        copied = true
    }
}

/** Another agent's message, or a scheduled one: closed to one line until it is pressed. */
@Composable
private fun T3AgentMessage(row: T3Row, labels: T3Labels, model: T3SessionModel, openThread: (String) -> Unit) {
    var open by rememberSaveable(row.id) { mutableStateOf(false) }
    Column(Modifier.padding(bottom = 8.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp))
        .background(T3Ink.Bubble.color)) {
        NessiePressable({ model.keep(row.id); open = !open }, Modifier.fillMaxWidth(), NessieFeedback.Fade,
            isSelected = open) {
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(horizontal = 14.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                T3Symbol(if (row.yes("scheduled")) T3Glyph.CalendarBadgeClock else T3Glyph.BubbleLeft, 14.dp,
                    T3Ink.BubbleMuted)
                T3Text(row["title"], Modifier.weight(1f, fill = false), weight = FontWeight.Medium,
                    ink = T3Ink.BubbleMuted, maxLines = 1)
                T3Text(if (open) "" else row["summary"], Modifier.weight(1f), ink = T3Ink.BubbleMuted, maxLines = 1)
                T3Chevron(open)
            }
        }
        if (open) Column(Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            T3Markdown(model.session, row.text, row.paths, ink = T3Ink.BubbleInk)
            if (row.thread.isNotEmpty()) NessiePressable({ openThread(row.thread) }, Modifier.heightIn(min = 32.dp),
                NessieFeedback.Fade) {
                T3Text(labels.thread, size = T3Size.Small, weight = FontWeight.Medium, ink = T3Ink.Link)
            }
        }
    }
}
