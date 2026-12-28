package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/**
 * T3's model picker. Which models there are, which are favourites and which are not comes from T3 Code on the
 * computer; its rules lay the list out and this draws it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun T3ModelPicker(model: T3SessionModel, close: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val done: () -> Unit = {
        model.scope.launch { sheet.hide() }.invokeOnCompletion { close() }
    }
    ModalBottomSheet(close, sheetState = sheet, containerColor = T3Ink.Screen.color, tonalElevation = 0.dp,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp), dragHandle = {
            Box(Modifier.padding(vertical = 8.dp).size(32.dp, 4.dp)
                .background(T3Ink.Foreground.color.copy(alpha = 0.3f), CircleShape))
        }) {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.8f).imePadding().navigationBarsPadding()) {
            T3Models(model, done)
        }
    }
}

@Composable
private fun T3Models(model: T3SessionModel, done: () -> Unit) {
    var picker by remember { mutableStateOf<T3Picker?>(null) }
    var rail by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var toggled by remember { mutableStateOf(emptySet<String>()) }
    val catalog = model.detail?.text("catalogKey")
    LaunchedEffect(listOf(rail, query, toggled, model.selection, model.stars, catalog, model.runtimeMode)) {
        model.picker(rail, query, toggled)?.let { picker = it }
    }
    val shown = picker
        ?: return Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { T3Spinner(24.dp) }
    Row(Modifier.fillMaxSize()) {
        Column(Modifier.width(60.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (tab in shown.tabs) T3RailTab(tab, query.isEmpty() && tab.key == shown.rail) {
                query = ""
                rail = tab.key
            }
        }
        Box(Modifier.width(1.dp).fillMaxHeight().background(T3Ink.Foreground.color.copy(alpha = 0.08f)))
        BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
            val pinned = maxHeight >= maxOf(400.dp, 200.dp + 50.dp * shown.options.size)
            Column(Modifier.fillMaxSize()) {
                key(shown.rail) {
                    LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(top = 5.dp)) {
                        items(shown.rows, key = { it.id }) { row ->
                            T3PickerRow(row, shown.stars, model, done) {
                                toggled = if (row.key in toggled) toggled - row.key else toggled + row.key
                            }
                        }
                        if (!pinned) item("options") {
                            Box(Modifier.padding(vertical = 12.dp)) { T3ModelOptions(shown, model) }
                        }
                    }
                }
                if (pinned) T3ModelOptions(shown, model)
                T3SearchField(query, shown.find, Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    clear = model.session.copy("Clear")) { query = it }
            }
        }
    }
}

@Composable
private fun T3RailTab(tab: T3Picker.Tab, selected: Boolean, press: () -> Unit) {
    NessiePressable(press, Modifier.size(48.dp).clip(RoundedCornerShape(12.dp))
        .background(if (selected) T3Ink.Grouped.color else Color.Transparent), NessieFeedback.Fade,
        label = tab.label, isSelected = selected, contentAlignment = Alignment.Center) {
        if (tab.mark == null) T3Symbol(T3Glyph.StarFill, 20.dp, if (selected) T3Ink.Foreground else T3Ink.Muted)
        else T3ProviderIcon(tab.mark, Modifier.alpha(if (selected) 1f else 0.72f), 24.dp,
            if (selected) T3Ink.Grouped else T3Ink.Screen)
    }
}

/** T3's round search field. Its cross empties it; one that was opened by a button keeps the cross to close it. */
@Composable
internal fun T3SearchField(
    query: String, hint: String, modifier: Modifier = Modifier, clear: String, focused: Boolean = false,
    close: (() -> Unit)? = null, write: (String) -> Unit,
) {
    val focus = remember { FocusRequester() }
    if (focused) LaunchedEffect(Unit) { focus.requestFocus() }
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp).background(T3Ink.Grouped.color, CircleShape)
        .padding(start = 14.dp, end = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        T3Symbol(T3Glyph.Magnifyingglass, 16.dp)
        BasicTextField(query, write, Modifier.weight(1f).focusRequester(focus), singleLine = true,
            textStyle = t3Style(T3Size.Body.letters, T3Size.Body.line).copy(color = T3Ink.Foreground.color),
            cursorBrush = SolidColor(T3Ink.Primary.color), decorationBox = { field ->
                Box {
                    if (query.isEmpty()) T3Text(hint, size = T3Size.Body, ink = T3Ink.Muted, maxLines = 1)
                    field()
                }
            })
        if (query.isNotEmpty() || close != null) NessiePressable(close ?: { write("") }, Modifier.size(40.dp),
            NessieFeedback.Fade, label = clear, contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.XmarkCircleFill, 18.dp)
        }
    }
}

@Composable
private fun T3PickerRow(
    row: T3Picker.Row, stars: Boolean, model: T3SessionModel, done: () -> Unit, toggle: () -> Unit,
) {
    when (row.kind) {
        "header" -> Row(Modifier.padding(start = 14.dp, end = 14.dp, top = 5.dp, bottom = 6.dp)
            .semantics { heading() }, horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (row.mark != null) T3ProviderIcon(row.mark, size = 15.dp) else T3Symbol(T3Glyph.StarFill, 13.dp)
            T3Text(row.label, size = T3Size.Small, weight = FontWeight.Bold, ink = T3Ink.Muted, maxLines = 1)
        }
        "model" -> T3ModelRow(row, stars, model, done)
        "backend", "older" -> NessiePressable(toggle, Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .padding(horizontal = 20.dp), NessieFeedback.Fade, isSelected = row.open) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                if (row.kind == "older") return@Row T3Text(row.label, size = T3Size.Body, ink = T3Ink.Muted)
                Column(Modifier.weight(1f)) {
                    T3Text(row.label, size = T3Size.Body, weight = FontWeight.Medium, maxLines = 1)
                    if (row.detail.isNotEmpty()) T3Text(row.detail, size = T3Size.Small, ink = T3Ink.Muted,
                        maxLines = 1)
                }
                row.count?.let { T3Text(it.toString(), size = T3Size.Small, ink = T3Ink.Muted, digits = true) }
                row.open?.let { T3Chevron(it, 12.dp, sideways = true) }
            }
        }
        else -> {
            val empty = row.kind == "empty"
            T3Text(row.label, Modifier.fillMaxWidth().padding(horizontal = 14.dp,
                vertical = if (empty) 32.dp else 8.dp), ink = T3Ink.Muted,
                align = if (empty) TextAlign.Center else TextAlign.Start)
        }
    }
}

@Composable
private fun T3ModelRow(row: T3Picker.Row, stars: Boolean, model: T3SessionModel, done: () -> Unit) {
    val ground = if (row.selected) T3Ink.Grouped else T3Ink.Screen
    Row(Modifier.padding(start = 8.dp, end = 8.dp, bottom = 2.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp))
        .background(ground.color).padding(start = 12.dp, end = if (stars) 0.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        NessiePressable({
            model.scope.launch {
                model.pick(row.key)
                done()
            }
        }, Modifier.weight(1f).alpha(if (row.enabled) 1f else 0.45f), NessieFeedback.Fade, row.enabled,
            isSelected = row.selected) {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(top = 5.25.dp, end = 7.dp, bottom = 5.25.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                T3Radio(row.selected)
                row.mark?.let {
                    // The initials take no room of their own: icon and initials stand centred on the icon's place.
                    Box(Modifier.width(20.dp).wrapContentWidth(unbounded = true)) {
                        T3ProviderIcon(it, size = 20.dp, ground = ground)
                    }
                }
                Column(Modifier.weight(1f)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        T3Text(row.label, Modifier.weight(1f, fill = false), T3Size.Body,
                            if (row.selected) FontWeight.Bold else FontWeight.Medium, maxLines = 2)
                        for (badge in row.badges) T3Text(badge, Modifier
                            .background(T3Ink.Foreground.color.copy(alpha = 0.07f), RoundedCornerShape(6.dp))
                            .padding(horizontal = 5.25.dp, vertical = 1.75.dp),
                            T3Size.Micro, FontWeight.Bold, T3Ink.Muted, maxLines = 1)
                    }
                    if (row.detail.isNotEmpty()) T3Text(row.detail, size = T3Size.Small, ink = T3Ink.Muted,
                        maxLines = 1)
                    if (row.notice.isNotEmpty()) T3Text(row.notice, size = T3Size.Small, ink = T3Ink.Warning,
                        maxLines = 2)
                }
            }
        }
        if (stars) NessiePressable({ model.star(row.key) }, Modifier.size(48.dp), NessieFeedback.Fade,
            label = row.star, contentAlignment = Alignment.Center) {
            T3Symbol(if (row.favorite) T3Glyph.StarFill else T3Glyph.Star, 18.dp,
                if (row.favorite) T3Ink.Foreground else T3Ink.Muted)
        }
    }
}

/** Material's radio button as T3 draws it. The row around it is what speaks and is pressed. */
@Composable
private fun T3Radio(selected: Boolean) {
    val ink = (if (selected) T3Ink.Primary else T3Ink.Muted).color
    Box(Modifier.size(21.dp), Alignment.Center) {
        Box(Modifier.size(17.5.dp).border(2.dp, ink, CircleShape), Alignment.Center) {
            if (selected) Box(Modifier.size(8.75.dp).background(ink, CircleShape))
        }
    }
}

/** How hard the chosen model thinks, its context, and what it may do without asking. */
@Composable
private fun T3ModelOptions(picker: T3Picker, model: T3SessionModel) {
    if (picker.options.isEmpty()) return
    val edge = T3Ink.Border.color
    Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 2.dp)) {
        Row(Modifier.padding(start = 6.dp, end = 6.dp, bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            T3Text(picker.title, size = T3Size.Small, weight = FontWeight.Bold, ink = T3Ink.Muted)
            if (picker.model.isNotEmpty()) T3Text("· " + picker.model, size = T3Size.Small, ink = T3Ink.Muted,
                maxLines = 1)
        }
        Column(Modifier.clip(RoundedCornerShape(16.dp)).background(T3Ink.Grouped.color)) {
            picker.options.forEachIndexed { index, option ->
                Box(Modifier.fillMaxWidth().drawBehind {
                    if (index > 0) drawLine(edge, Offset(16.dp.toPx(), 0f), Offset(size.width, 0f), 1.dp.toPx())
                }) { T3ModelOption(option, model) }
            }
        }
    }
}

@Composable
private fun T3ModelOption(option: T3Picker.Option, model: T3SessionModel) {
    val set = { value: Any -> model.scope.launch { model.setOption(option.id, value) } }
    if (option.kind == "switch") return Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
        .padding(start = 16.dp, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        T3Text(option.label, Modifier.weight(1f), T3Size.Body)
        Switch(option.on, { set(it) }, colors = SwitchDefaults.colors(checkedTrackColor = T3Ink.Primary.color,
            checkedThumbColor = Color.White, uncheckedTrackColor = T3Ink.Badge.color,
            uncheckedThumbColor = T3Ink.Muted.color, uncheckedBorderColor = T3Ink.Border.color))
    }
    T3Menu(option.choices.map { choice ->
        T3MenuItem(choice.label, choice.detail, selected = choice.selected) { set(choice.id) }
    }, option.label + ", " + option.value) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            T3Text(option.label, Modifier.weight(1f), T3Size.Body, maxLines = 1)
            T3Text(option.value, size = T3Size.Label, ink = T3Ink.Muted, maxLines = 1)
            T3Symbol(T3Glyph.ChevronDown, 12.dp)
        }
    }
}
