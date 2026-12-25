package works.nessie.family.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

/** A hairline between rows. */
@Composable
fun FamLine(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(LocalFamPalette.current.line))
}

/** Rows of the same things, with a hairline under each but the last. */
@Composable
fun <Item> FamRows(items: List<Item>, modifier: Modifier = Modifier, row: @Composable (Item) -> Unit) {
    Column(modifier.fillMaxWidth()) {
        items.forEachIndexed { index, item ->
            if (index > 0) FamLine()
            row(item)
        }
    }
}

/** The square a row's icon stands on. With a person's colour it stands on their wash: a young child's day. */
@Composable
fun FamRowIcon(icon: NessieIconName, modifier: Modifier = Modifier, colour: FamPersonColour? = null) {
    val palette = LocalFamPalette.current
    val ink = colour?.ink(palette) ?: palette.ink
    val fill = colour?.ink(palette)?.copy(alpha = palette.tint + 0.04f) ?: palette.surface
    Box(
        modifier.size(38.dp * unit).background(fill, RoundedCornerShape(FamRadius.button)),
        contentAlignment = Alignment.Center,
    ) { NessieIcon(icon, tint = ink) }
}

/** The arrow at the end of a row that opens something. */
@Composable
fun FamChevron(modifier: Modifier = Modifier) {
    NessieIcon(NessieIconName.ChevronRight, modifier, NessieIconSize.Sm, tint = LocalFamPalette.current.mark)
}

/** A row that opens something: a mark, a name, a line about it, and what it is worth knowing at the end. */
@Composable
fun FamRow(
    title: String, modifier: Modifier = Modifier, line: String? = null, lines: Int = 1, isNew: Boolean = false,
    onClick: (() -> Unit)? = null, mark: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val row = @Composable {
        Row(
            Modifier.fillMaxWidth().heightIn(min = maxOf(60.dp, LocalFamView.current.press)).padding(vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(FamSpace.inner),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (mark != null) Box(Modifier.clearAndSetSemantics {}) { mark() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(FamSpace.hair)) {
                FamText(title, FamType.Item, weight = if (isNew) FontWeight.W600 else null)
                if (!line.isNullOrEmpty()) {
                    FamText(line, FamType.Note, colour = if (isNew) palette.ink else palette.inkMuted, maxLines = lines)
                }
            }
            trailing?.invoke()
        }
    }
    if (onClick != null) FamPress(onClick, modifier, spread = FamSpace.small) { row() }
    else Box(modifier.semantics(mergeDescendants = true) {}) { row() }
}

/** Something with several things to do about it, kept together by a fine line: a helper. */
@Composable
fun FamCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .border(1.dp, LocalFamPalette.current.line, RoundedCornerShape(FamRadius.tile))
            .padding(FamSpace.pad),
        verticalArrangement = Arrangement.spacedBy(FamSpace.inner), content = content,
    )
}

/** Something allowed or not: it saves when it is pressed. Without `onChange` it only says how it stands. */
@Composable
fun FamSwitchRow(
    title: String, isOn: Boolean, modifier: Modifier = Modifier, note: String? = null, isBusy: Boolean = false,
    onChange: ((Boolean) -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val press = if (onChange == null) Modifier.semantics(mergeDescendants = true) {}
        else Modifier.toggleable(isOn, enabled = !isBusy, role = Role.Switch, onValueChange = onChange)
    Row(
        modifier.fillMaxWidth().then(press).heightIn(min = 44.dp).padding(vertical = FamSpace.tight),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.inner), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            FamText(title, FamType.Note)
            if (!note.isNullOrEmpty()) FamText(note, FamType.Small, colour = palette.inkMuted)
        }
        if (onChange != null) {
            Switch(
                isOn, onCheckedChange = null, enabled = !isBusy,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = palette.onAction, checkedTrackColor = palette.action,
                    checkedBorderColor = Color.Transparent, uncheckedThumbColor = palette.onAction,
                    uncheckedTrackColor = palette.pressed, uncheckedBorderColor = Color.Transparent,
                ),
            )
        }
    }
}

/** The title of a page that is being written, as large as it reads. It wraps, and never takes a line break. */
@Composable
fun FamTitleField(
    value: String, onValueChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier,
    label: String = placeholder,
) {
    val palette = LocalFamPalette.current
    BasicTextField(
        value, { typed -> onValueChange(typed.replace('\n', ' ')) },
        modifier.fillMaxWidth().semantics { contentDescription = label },
        textStyle = FamType.Title.style.copy(color = palette.ink),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences), cursorBrush = SolidColor(palette.link),
    ) { field ->
        Box {
            if (value.isEmpty()) FamText(placeholder, FamType.Title, colour = palette.inkMuted)
            field()
        }
    }
}

/** One field: ask, add, look for. What it can do beside typing stands at its end. */
@Composable
fun FamField(
    value: String, onValueChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier,
    label: String = placeholder, icon: NessieIconName? = null, action: ImeAction = ImeAction.Done,
    onSubmit: () -> Unit = {}, actions: (@Composable () -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val press = LocalFamView.current.press
    val shape = RoundedCornerShape(FamRadius.field)
    var isFocused by remember { mutableStateOf(false) }
    Row(
        modifier
            .fillMaxWidth()
            .background(palette.surface, shape)
            .border(2.dp, if (isFocused) palette.link else Color.Transparent, shape)
            .heightIn(min = maxOf(FamSize.field, press + FamSpace.small))
            .padding(start = FamSpace.pad, end = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.hair), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) NessieIcon(icon, Modifier.padding(end = FamSpace.small), tint = palette.inkMuted)
        BasicTextField(
            value, onValueChange,
            Modifier.weight(1f).onFocusChanged { isFocused = it.isFocused }.semantics { contentDescription = label },
            textStyle = FamType.Body.style.copy(color = palette.ink), singleLine = true,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = action),
            keyboardActions = KeyboardActions(onAny = { onSubmit() }), cursorBrush = SolidColor(palette.link),
        ) { field ->
            Box(Modifier.heightIn(min = press), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) {
                    FamText(placeholder, FamType.Body, colour = palette.inkMuted, maxLines = 1)
                }
                field()
            }
        }
        actions?.invoke()
    }
}
