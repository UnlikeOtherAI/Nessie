package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** Reads the totals again when what they are worked out over changes. */
@Composable
internal fun TableTotalsReading(model: TablePageModel, layout: TableLayoutModel) {
    LaunchedEffect(layout, layout.totals, model.parts.filter, model.parts.trimmedSearch, model.rows) { layout.read() }
}

/** The totals under the list of records (`GridFooter.tsx` on the web). In the grid each one stands
 * under its own column instead. */
@Composable
internal fun TableFooterTotals(
    session: PageSession, model: TablePageModel, layout: TableLayoutModel, failed: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var choosing by remember(model.tableId) { mutableStateOf(false) }
    TableTotalsReading(model, layout)

    val totals = layout.totals
    val total = model.total
    val title = if (totals.isEmpty() || total == null) null
    else session.tablesCount("footer.of", total, "formatted" to session.tableCount(total))
    NessieSection(title = title) {
        totals.forEach { item ->
            NessieListRow(
                item.field.name, subtitle = layout.choiceName(item.field.style.type, item.summary),
                meta = layout.text(item), onClick = { choosing = true },
            )
        }
        NessieListRow(
            session.tables("footer.addTotal"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Neutral),
            onClick = { choosing = true },
        )
    }
    NessieSheet(
        title = session.tables("footer.addTotal"), isPresented = choosing, onClose = { choosing = false },
        size = NessieSheetSize.Large,
    ) {
        TableStack {
            layout.columns.forEach { field ->
                NessieFormField(field.name) {
                    NessieSelect(
                        session.tables("footer.menu", "name" to field.name), layout.shown.footer[field.key] ?: "none",
                        { summary ->
                            scope.launch {
                                layout.choose(field.key, summary)?.let { refusal ->
                                    choosing = false
                                    failed(refusal)
                                }
                            }
                        },
                        layout.choices(field.style.type).map {
                            NessieOption(it, layout.choiceName(field.style.type, it))
                        },
                    )
                }
            }
        }
    }
}
