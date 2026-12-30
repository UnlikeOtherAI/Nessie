package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePressable

/** T3's composer: one line at rest, and the text above its controls while someone writes. */
@Composable
internal fun T3Composer(
    model: T3SessionModel, draft: T3Draft, openModels: () -> Unit, openDrawer: (String) -> Unit,
) {
    val session = model.session
    val interaction = remember { MutableInteractionSource() }
    val writing by interaction.collectIsFocusedAsState()
    val focus = remember { FocusRequester() }
    val expanded = writing || draft.text.isNotEmpty()
    val dictation = rememberDictationControl(session) { words ->
        draft.write(listOf(draft.text.trimEnd(), words).filter(String::isNotEmpty).joinToString(" "))
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        dictation?.let { DictationFeedback(it, session.copy) }
        val shape = RoundedCornerShape(27.dp)
        T3ComposerLayout(expanded, Modifier.fillMaxWidth().clip(shape).background(T3Ink.Composer.color)
            .border(1.dp, T3Ink.ComposerEdge.color, shape)
            .combinedClickable(remember { MutableInteractionSource() }, null, enabled = model.canSend) {
                focus.requestFocus()
            }.padding(horizontal = 2.dp, vertical = if (expanded) 4.dp else 2.dp)) {
            T3Editor(model, draft, expanded, interaction, Modifier.focusRequester(focus))
            T3Plus(model, draft, openDrawer)
            Row(verticalAlignment = Alignment.CenterVertically) {
                T3ModelButton(model, expanded, openModels)
                dictation?.let { T3Microphone(it, model.canSend && !model.busy) }
                T3Action(model, draft)
            }
        }
        val reason = when {
            !model.canSend && model.currentRead ->
                session.dev(if (model.bridgeReady) "t3Session.ticketPlaceholder" else "t3Session.readOnlyPlaceholder")
            expanded && model.agent.isNotEmpty() ->
                session.dev("t3Session.steering.managedBy", "agent" to model.agent)
            else -> ""
        }
        if (reason.isNotEmpty()) T3Text(reason, Modifier.padding(horizontal = 16.dp), T3Size.Tiny, ink = T3Ink.Muted)
    }
}

@Composable
private fun T3Editor(
    model: T3SessionModel, draft: T3Draft, expanded: Boolean, interaction: MutableInteractionSource,
    modifier: Modifier,
) {
    val hint = model.drawing?.labels?.ask ?: model.session.dev("t3Session.askAnything")
    BasicTextField(
        draft.text, { if (!model.busy) draft.write(it) }, modifier.fillMaxWidth(), enabled = model.canSend,
        textStyle = t3Style(T3Size.Body.letters, T3Size.Body.line).copy(color = T3Ink.Foreground.color),
        maxLines = if (expanded) 8 else 1, interactionSource = interaction,
        cursorBrush = SolidColor(T3Ink.Primary.color),
        decorationBox = { field ->
            Box {
                if (draft.text.isEmpty()) T3Text(hint, size = T3Size.Body, ink = T3Ink.Muted, maxLines = 1)
                field()
            }
        },
    )
}

@Composable
private fun T3Plus(model: T3SessionModel, draft: T3Draft, openDrawer: (String) -> Unit) {
    val session = model.session
    val drawers = listOf("workspace" to NessieIconName.Folder, "branches" to NessieIconName.Merge,
        "terminal" to NessieIconName.Terminal).map { (kind, icon) ->
        T3MenuItem(session.dev("t3Session.drawers.$kind"), icon = icon, enabled = model.currentRead) {
            openDrawer(kind)
        }
    }
    val items = buildList {
        if (model.canQueue(draft)) add(t3Queue(model, draft))
        add(T3MenuItem(session.dev("sections.computers"), icon = NessieIconName.Computer) { openDrawer("computers") })
        model.drawing?.takeIf { it.agentRows.isNotEmpty() }?.let {
            add(T3MenuItem(it.labels.agentList, icon = NessieIconName.Bot) { openDrawer("agents") })
        }
        addAll(drawers)
    }
    T3Menu(items, session.copy("More")) {
        Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.Plus, t3Scaled(20.dp), T3Ink.Foreground)
        }
    }
}

private fun t3Queue(model: T3SessionModel, draft: T3Draft) =
    T3MenuItem(model.session.dev("t3Session.queue"), icon = NessieIconName.Clock) { model.send(draft, true) }

@Composable
private fun T3ModelButton(model: T3SessionModel, expanded: Boolean, openModels: () -> Unit) {
    val button = model.drawing?.button ?: return
    val focus = LocalFocusManager.current
    val spoken = listOf(model.session.dev("t3Session.chooseProvider"), button.label, button.name, button.summary)
        .filter(String::isNotEmpty).distinct().joinToString(", ")
    NessiePressable({ focus.clearFocus(); openModels() }, Modifier.alpha(if (model.canSend) 1f else 0.45f),
        NessieFeedback.Fade, enabled = model.canSend && !model.busy, label = spoken) {
        Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 8.dp).clearAndSetSemantics { },
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            T3ProviderIcon(button, size = 18.dp, ground = T3Ink.Grouped)
            if (expanded) {
                T3Text(button.name, weight = FontWeight.Medium, maxLines = 1)
                if (button.summary.isNotEmpty()) T3Text(button.summary, Modifier.widthIn(max = 120.dp), T3Size.Tiny,
                    ink = T3Ink.Muted, maxLines = 1)
            }
            T3Symbol(T3Glyph.ChevronDown, t3Scaled(10.dp), T3Ink.Foreground)
        }
    }
}

@Composable
private fun T3Microphone(dictation: DictationControl, enabled: Boolean) {
    val action = dictation.action
    NessiePressable(action.onClick, Modifier.size(44.dp), NessieFeedback.Fade, enabled && action.enabled,
        label = action.label, contentAlignment = Alignment.Center) {
        if (dictation.busy) T3Spinner() else T3Symbol(
            if (dictation.recording) T3Glyph.StopFill else T3Glyph.Mic, t3Scaled(20.dp),
            if (dictation.recording) T3Ink.Danger else T3Ink.Foreground)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun T3Action(model: T3SessionModel, draft: T3Draft) {
    val session = model.session
    val sendable = model.sendable(draft)
    var choosing by remember { mutableStateOf(false) }
    when {
        model.busy -> Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { T3Spinner(20.dp) }
        model.run != null && draft.text.isEmpty() -> NessiePressable(model::interrupt, Modifier.size(44.dp),
            NessieFeedback.Fade, model.canSend, label = model.drawing?.labels?.stop ?: session.copy("Stop"),
            contentAlignment = Alignment.Center) {
            T3Circle(T3Glyph.StopFill, T3Ink.Danger.color, T3Ink.DangerSoft.color)
        }
        else -> Box {
            val label = session.dev(if (draft.attempt == null) "t3Session.send" else "chat.retry")
            // Held down, it offers to wait for the turn at work, as T3's does.
            Box(Modifier.size(44.dp).clip(CircleShape).semantics { contentDescription = label }.combinedClickable(
                enabled = sendable, role = Role.Button, onLongClickLabel = session.dev("t3Session.queue"),
                onLongClick = { if (model.canQueue(draft)) choosing = true }) { model.send(draft) },
                contentAlignment = Alignment.Center) {
                val ink = T3Ink.Foreground.color
                T3Circle(T3Glyph.ArrowUp, if (sendable) Color.White else ink.copy(alpha = 0.38f),
                    if (sendable) T3Ink.Primary.color else ink.copy(alpha = 0.12f))
            }
            T3Popover(choosing, listOf(t3Queue(model, draft))) { choosing = false }
        }
    }
}

@Composable
private fun T3Circle(glyph: T3Glyph, ink: Color, ground: Color) {
    Box(Modifier.size(30.dp).background(ground, CircleShape), contentAlignment = Alignment.Center) {
        T3Symbol(glyph, 16.dp, tint = ink)
    }
}

/**
 * The text, the plus and the controls. The text keeps its place in the tree when it moves above the others, so the
 * keyboard stays up.
 */
@Composable
private fun T3ComposerLayout(expanded: Boolean, modifier: Modifier, content: @Composable () -> Unit) {
    Layout(content, modifier) { (editor, plus, tail), limits ->
        val width = limits.maxWidth
        val free = Constraints()
        val add = plus.measure(free)
        val controls = tail.measure(Constraints(maxWidth = (width - add.width).coerceAtLeast(0)))
        val room = if (expanded) width - 28.dp.roundToPx() else width - add.width - controls.width - 4.dp.roundToPx()
        val text = editor.measure(Constraints.fixedWidth(room.coerceAtLeast(0)))
        val row = maxOf(add.height, controls.height)
        val gap = 10.dp.roundToPx()
        val height = if (expanded) gap + text.height + 4.dp.roundToPx() + row else maxOf(row, text.height)
        layout(width, height) {
            val middle = height - row / 2
            if (expanded) text.placeRelative(14.dp.roundToPx(), gap)
            else text.placeRelative(add.width + 2.dp.roundToPx(), middle - text.height / 2)
            add.placeRelative(0, middle - add.height / 2)
            controls.placeRelative(width - controls.width, middle - controls.height / 2)
        }
    }
}

/** How many agents work, above the composer, with the way back to the end of the session beside it. */
@Composable
internal fun T3FloatingStatus(
    agents: String, showsEnd: Boolean, labels: T3Labels, modifier: Modifier = Modifier, toAgents: () -> Unit,
    toEnd: () -> Unit,
) {
    val pill = CircleShape
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        if (agents.isNotEmpty()) NessiePressable(toAgents, Modifier.clip(pill).background(T3Ink.Card.color)
            .border(1.dp, T3Ink.Border.color, pill), NessieFeedback.Fade, label = "${labels.agentList}, $agents") {
            Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 14.dp).clearAndSetSemantics { },
                horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                T3Symbol(T3Glyph.Person2, 13.dp, T3Ink.Foreground)
                T3Text(agents, size = T3Size.Small, weight = FontWeight.Medium, maxLines = 1, digits = true)
            }
        }
        if (showsEnd) NessiePressable(toEnd, Modifier.size(44.dp).clip(pill).background(T3Ink.Card.color)
            .border(1.dp, T3Ink.Border.color, pill), NessieFeedback.Fade, label = labels.end,
            contentAlignment = Alignment.Center) { T3Symbol(T3Glyph.ChevronDown, 16.dp, T3Ink.Foreground) }
    }
}
