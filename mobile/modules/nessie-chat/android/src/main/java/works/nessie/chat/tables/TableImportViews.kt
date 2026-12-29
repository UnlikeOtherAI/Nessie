package works.nessie.chat

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** The types a file picker offers. Providers disagree on a CSV's type, so the name is checked too. */
private val tableImportMimeTypes = arrayOf(
    "text/csv", "text/comma-separated-values", "text/tab-separated-values",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream",
)

/** The import sheet: its steps, and "Import N rows" while the columns are being checked. */
@Composable
internal fun TableImportSheet(
    session: PageSession,
    model: TableImportModel,
    isPresented: Boolean,
    onClose: () -> Unit,
    /** Close the sheet and open the table the rows went into. */
    open: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val resolver = LocalContext.current.contentResolver
    var picked by remember(model) { mutableStateOf<Uri?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) picked = uri
    }
    LaunchedEffect(picked) {
        val uri = picked ?: return@LaunchedEffect
        try {
            val name = withContext(Dispatchers.IO) {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }
            }
            if (name == null) {
                model.problem = session.tables("transfer.import.failure.unreadable")
            } else {
                model.upload(uri.toString(), name)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            model.problem = session.tables("transfer.import.failure.unreadable")
        } finally {
            picked = null
        }
    }

    val proposal = (model.stage as? TableImportStage.Review)?.proposal
    val confirm = proposal?.let {
        NessieSheetAction(
            title = session.tablesCount(
                "transfer.import.start", it.rowCount, "formatted" to session.tableCount(it.rowCount),
            ),
            enabled = !model.busy,
            isLoading = model.busy,
        ) { scope.launch { model.begin() } }
    }
    NessieSheet(
        title = session.tables("actions.import"),
        isPresented = isPresented,
        onClose = onClose,
        size = NessieSheetSize.Large,
        confirm = confirm,
    ) {
        TableImportSteps(session, model, pickFile = { picker.launch(tableImportMimeTypes) }, open = open)
    }
}

/** The import sheet's content, step by step. */
@Composable
private fun TableImportSteps(
    session: PageSession, model: TableImportModel, pickFile: () -> Unit, open: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    model.problem?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    if (model.gettingReady) NessieSpinner(label = session.tables("transfer.import.progress.gettingReady"))
    when (val stage = model.stage) {
        is TableImportStage.ReadFailed -> NessiePageMargin {
            NessieErrorState(
                stage.sentence, layout = NessieStateLayout.Inline,
                onRetry = { scope.launch { model.resume(stage.link) } },
            )
        }
        TableImportStage.Source, is TableImportStage.PreviewFailed -> TableStack {
            if (stage is TableImportStage.PreviewFailed && model.problem == null) {
                NessieErrorState(
                    stage.sentence, layout = NessieStateLayout.Inline,
                    onRetry = { scope.launch { model.retryPreview() } },
                )
            }
            NessieText(session.tables("transfer.import.source.title"), role = NessieTextRole.Heading)
            NessieButton(
                session.tables(
                    if (model.busy) "transfer.import.source.uploading" else "transfer.import.source.upload",
                ),
                onClick = pickFile, icon = NessieIconName.Upload,
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = model.busy,
            )
            NessieButton(
                session.tables("transfer.import.source.documents"), onClick = { scope.launch { model.browse() } },
                icon = NessieIconName.FileText, fullWidth = true, enabled = !model.busy,
            )
        }
        TableImportStage.Documents -> {
            val directory = model.directory
            if (directory.spaces.isNotEmpty()) {
                TableStack {
                    NessieFormField(session.tables("transfer.import.source.space")) {
                        NessieSelect(
                            session.tables("transfer.import.source.space"), directory.spaceId,
                            { scope.launch { model.browse(it) } },
                            directory.spaces.map { NessieOption(it.id, it.title) },
                        )
                    }
                }
            }
            val failure = directory.failure
            when {
                directory.pending != null -> NessieSpinner()
                failure != null -> NessiePageMargin {
                    val spaceId = directory.spaceId
                    NessieErrorState(
                        failure, layout = NessieStateLayout.Inline,
                        onRetry = { scope.launch { model.browse(spaceId) } },
                    )
                }
                directory.documents.isEmpty() -> NessieEmptyState(
                    session.tables("importPicker.empty"), icon = NessieIconName.FileText,
                )
                else -> NessieSection(title = session.tables("transfer.import.source.document")) {
                    directory.documents.forEach { document ->
                        NessieListRow(
                            document.title,
                            leading = NessieRowLeading.Icon(NessieIconName.FileText, NessieTone.Neutral),
                            accessory = NessieRowAccessory.Chevron,
                            onClick = { scope.launch { model.pick(document) } },
                        )
                    }
                }
            }
        }
        TableImportStage.Reading -> NessieSpinner(label = session.tables("transfer.import.source.reading"))
        is TableImportStage.Sheets -> NessieSection(title = session.tables("transfer.import.sheet.title")) {
            stage.sheets.forEach { sheet ->
                NessieListRow(
                    sheet, accessory = NessieRowAccessory.Chevron,
                    onClick = { scope.launch { model.pickSheet(sheet) } },
                )
            }
        }
        // Reading replaces the review. Keep the preview job alive in the sheet's scope.
        is TableImportStage.Review -> TableImportReview(session, model, stage.proposal) { first ->
            scope.launch { model.setFirstRowIsHeadings(first) }
        }
        is TableImportStage.Progress -> TableImportProgress(session, model, stage.imported, open)
    }
}
