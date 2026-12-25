package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

/** The editor a column's type takes, without its label: the page of a row and a cell of the grid both
 * change a value here (`CellEditor.tsx` on the web). It holds text, which `tableCellInput` reads back.
 * A box to tick has none of its own: each screen shows that in its own way.
 * The same editor lives in ios/Tables/TableValueField.swift. */
@Composable
internal fun TableCellField(
    session: PageSession, column: TableColumn, text: String, set: (String) -> Unit, hasError: Boolean,
    /** For the field that takes the keyboard. */
    modifier: Modifier = Modifier,
    startsAtEnd: Boolean = false,
    onSubmit: (() -> Unit)? = null,
) {
    when (val type = column.style.type) {
        TableColumnType.MULTILINE ->
            NessieTextArea(text, set, column.name, modifier, hasError = hasError, startsAtEnd = startsAtEnd)
        TableColumnType.DATE, TableColumnType.INSTANT -> TableCellTime(session, column, text, set)
        TableColumnType.CHOICE -> {
            val blank = session.tables("editor.blank")
            NessieSelect(
                blank, text, set,
                listOf(NessieOption("", blank)) + column.style.choices.map { NessieOption(it.code, it.label) },
                hasError = hasError,
            )
        }
        else -> {
            val keyboard = tableKeyboard(type)
            NessieTextField(
                text, set, column.name, modifier, hasError = hasError, startsAtEnd = startsAtEnd,
                keyboardOptions = if (onSubmit == null) keyboard else keyboard.copy(imeAction = ImeAction.Done),
                onSubmit = onSubmit,
            )
        }
    }
}

private fun tableKeyboard(type: TableColumnType): KeyboardOptions {
    val keyboard = when (type) {
        // The number pad has no minus sign, so figures use the full keyboard's digits.
        TableColumnType.INTEGER, TableColumnType.DECIMAL -> KeyboardType.Ascii
        TableColumnType.EMAIL -> KeyboardType.Email
        TableColumnType.URL -> KeyboardType.Uri
        TableColumnType.PHONE -> KeyboardType.Phone
        else -> return KeyboardOptions.Default
    }
    return KeyboardOptions(capitalization = KeyboardCapitalization.None, keyboardType = keyboard)
}

/** A blank date shows as Blank, never as today; a set one has its picker and a way to clear it. */
@Composable
private fun TableCellTime(session: PageSession, column: TableColumn, text: String, set: (String) -> Unit) {
    val isDay = column.style.type == TableColumnType.DATE
    fun written(date: Date): String =
        if (isDay) SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date) else tableInstantString(date)
    val blank = session.tables("editor.blank")
    if (text.isEmpty()) {
        NessieButton(blank, onClick = { set(written(Date())) })
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieDateField(
            column.name,
            (if (isDay) tablePickedDay(text) else parseTime(text)) ?: Date(),
            onChange = { set(written(it)) },
            mode = if (isDay) NessieDateMode.Date else NessieDateMode.DateTime,
            locale = session.copy.locale,
        )
        NessieLink(blank, onClick = { set("") }, icon = NessieIconName.Trash, destructive = true)
    }
}
