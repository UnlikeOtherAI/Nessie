package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import works.nessie.ui.*

private enum class DocsSheetPicking { Text, Fill, Border }

private const val BLACK = "#000000"
private val docsSheetFontSizes = listOf(8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36, 48, 72)
private val docsSheetEdges = listOf("all", "outer", "inner", "top", "right", "bottom", "left", "none")

private fun PageSession.sheetColour(hex: String?): String = when {
    hex.isNullOrEmpty() -> sheets("format.noColor")
    hex == BLACK -> sheets("format.black")
    else -> TicketColour.palette.firstOrNull { it.second == hex.lowercase() }
        ?.let { ticket("common.colourNames.${it.first}") } ?: hex
}

/**
 * How the selected cells look. Every choice is written at once, and the sheet behind it shows it.
 * The same page lives in ios/Docs/DocsSheetFormat.swift.
 */
@Composable
internal fun DocsSheetFormat(sheet: DocsSheetSession) {
    val session = sheet.page
    val style = sheet.style
    val enabled = !sheet.isMoving
    var picking by remember { mutableStateOf<DocsSheetPicking?>(null) }
    var borderColor by remember { mutableStateOf(BLACK) }
    fun apply(change: DocsSheetStyle) = sheet.apply(change)

    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            DocsSheetToggle(session, NessieIconName.Bold, "format.bold", style.bold, enabled) {
                apply(DocsSheetStyle(bold = it))
            }
            DocsSheetToggle(session, NessieIconName.Italic, "format.italic", style.italic, enabled) {
                apply(DocsSheetStyle(italic = it))
            }
            DocsSheetToggle(session, NessieIconName.Underline, "format.underline", style.underline, enabled) {
                apply(DocsSheetStyle(underline = it))
            }
            DocsSheetToggle(session, NessieIconName.Strikethrough, "format.strike", style.strike, enabled) {
                apply(DocsSheetStyle(strike = it))
            }
        }
    }
    DocsSheetNumbers(sheet, style, enabled)
    DocsSheetAlignment(sheet, style, enabled)
    NessieSection(title = session.sheets("format.colors")) {
        NessieListRow(
            session.sheets("format.textColor"), leading = NessieRowLeading.Icon(NessieIconName.TextFormat),
            accessory = NessieRowAccessory.Value(session.sheetColour(style.fontColor)),
            onClick = { picking = DocsSheetPicking.Text },
        )
        NessieListRow(
            session.sheets("format.fillColor"), leading = NessieRowLeading.Icon(NessieIconName.Appearance),
            accessory = NessieRowAccessory.Value(session.sheetColour(style.background)),
            onClick = { picking = DocsSheetPicking.Fill },
        )
    }
    DocsSheetBorderChoices(sheet, borderColor) { picking = DocsSheetPicking.Border }
    NessiePageMargin {
        NessieButton(
            session.sheets("format.clear"), { sheet.clear("formatting") }, fullWidth = true, enabled = enabled,
        )
    }
    val now = picking ?: return
    DocsSheetColour(
        session, session.sheets("format.color"),
        current = when (now) {
            DocsSheetPicking.Text -> style.fontColor
            DocsSheetPicking.Fill -> style.background
            DocsSheetPicking.Border -> borderColor
        }.orEmpty(),
        plain = if (now == DocsSheetPicking.Border) session.sheets("format.black") to BLACK
            else session.sheets("format.noColor") to "",
        close = { picking = null },
    ) {
        when (now) {
            DocsSheetPicking.Text -> apply(DocsSheetStyle(fontColor = it))
            DocsSheetPicking.Fill -> apply(DocsSheetStyle(background = it))
            DocsSheetPicking.Border -> borderColor = it
        }
    }
}

/** The product's own palette, and a way back to the ordinary colour, which [plain] names. */
@Composable
internal fun DocsSheetColour(
    session: PageSession, title: String, current: String, plain: Pair<String, String>, close: () -> Unit,
    choose: (String) -> Unit,
) {
    NessieSheet(title, isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        NessiePageMargin {
            NessieButton(plain.first, {
                choose(plain.second)
                close()
            }, fullWidth = true)
        }
        TicketColourResults(session, current) {
            choose(it)
            close()
        }
    }
}

@Composable
private fun DocsSheetToggle(
    session: PageSession, icon: NessieIconName, key: String, isOn: Boolean?, enabled: Boolean,
    change: (Boolean) -> Unit,
) {
    val active = isOn == true
    NessieIconButton(
        icon, session.sheets(key), { change(!active) }, Modifier.semantics { selected = active },
        variant = if (active) NessieIconButtonVariant.Filled else NessieIconButtonVariant.Tinted, enabled = enabled,
    )
}

@Composable
private fun DocsSheetNumbers(sheet: DocsSheetSession, style: DocsSheetStyle, enabled: Boolean) {
    val session = sheet.page
    val current = style.numberFormat ?: "general"
    var code by remember(style.numberFormat) { mutableStateOf(style.numberFormat.orEmpty()) }
    val known = DocsSheetRules.formats.firstOrNull { it.second.equals(current, ignoreCase = true) }?.second
    NessiePageMargin {
        NessieFormField(session.sheets("format.number")) {
            NessieSelect(
                session.sheets("format.custom"), known, { sheet.apply(DocsSheetStyle(numberFormat = it)) },
                DocsSheetRules.formats.map { NessieOption(it.second, session.sheets("number." + it.first)) },
                enabled = enabled,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.sheets("format.pattern"), help = session.sheets("format.patternHelp")) {
            NessieTextField(
                code, { code = it }, "#,##0.00", enabled = enabled,
                onSubmit = { if (code.isNotEmpty()) sheet.apply(DocsSheetStyle(numberFormat = code)) },
            )
        }
    }
    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieButton(
                session.sheets("format.lessDecimals"), { sheet.decimals(-1) }, size = NessieButtonSize.Compact,
                enabled = enabled,
            )
            NessieButton(
                session.sheets("format.moreDecimals"), { sheet.decimals(1) }, size = NessieButtonSize.Compact,
                enabled = enabled,
            )
        }
    }
}

@Composable
private fun DocsSheetAlignment(sheet: DocsSheetSession, style: DocsSheetStyle, enabled: Boolean) {
    val session = sheet.page
    NessiePageMargin {
        NessieFormField(session.sheets("format.align")) {
            NessieSelect(
                session.sheets("format.align"), style.hAlign ?: "general",
                { sheet.apply(DocsSheetStyle(hAlign = it)) },
                listOf("general", "left", "center", "right").map { NessieOption(it, session.sheets("align.$it")) },
                enabled = enabled,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.sheets("format.vertical")) {
            NessieSelect(
                session.sheets("format.vertical"), style.vAlign ?: "bottom",
                { sheet.apply(DocsSheetStyle(vAlign = it)) },
                listOf("top", "center", "bottom").map { NessieOption(it, session.sheets("vertical.$it")) },
                enabled = enabled,
            )
        }
    }
    val size = (style.fontSize ?: sheet.fontSize).toInt()
    NessiePageMargin {
        NessieFormField(session.sheets("format.size")) {
            NessieSelect(
                session.sheets("format.size"), size, { sheet.apply(DocsSheetStyle(fontSize = it.toDouble())) },
                (docsSheetFontSizes + size + sheet.fontSize.toInt()).distinct().sorted()
                    .map { NessieOption(it, it.toString()) },
                enabled = enabled,
            )
        }
    }
    NessieSwitchRow(session.sheets("format.wrap"), style.wrap == true, { sheet.apply(DocsSheetStyle(wrap = it)) })
}

@Composable
private fun DocsSheetBorderChoices(sheet: DocsSheetSession, color: String, pickColour: () -> Unit) {
    val session = sheet.page
    var line by remember { mutableStateOf("thin") }
    NessiePageMargin {
        NessieFormField(session.sheets("format.borderStyle")) {
            NessieSelect(
                session.sheets("format.borderStyle"), line, { line = it },
                listOf("thin", "medium", "thick", "double", "dotted").map {
                    NessieOption(it, session.sheets("border.$it"))
                },
            )
        }
    }
    NessieSection(title = session.sheets("format.borders")) {
        NessieListRow(
            session.sheets("format.borderColor"), leading = NessieRowLeading.Icon(NessieIconName.Appearance),
            accessory = NessieRowAccessory.Value(session.sheetColour(color)), onClick = pickColour,
        )
        docsSheetEdges.forEach { edges ->
            NessieListRow(session.sheets("edges.$edges"), onClick = {
                sheet.apply(DocsSheetStyle(borders = DocsSheetBorders(edges, line, color)))
            })
        }
    }
}
