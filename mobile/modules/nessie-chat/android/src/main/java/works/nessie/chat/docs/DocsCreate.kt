package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

private val docsSheetTypes = arrayOf(
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv", "text/comma-separated-values",
    "text/tab-separated-values",
)

/** What can be added to a folder: a document, a spreadsheet, a website, a wireframe, a folder, or files from here. */
internal class DocsCreator(
    val overflow: List<NessieMenuItem>,
    val newDocument: (() -> Unit)?,
    val newFolder: (() -> Unit)? = null,
)

@Composable
internal fun rememberDocsCreator(
    session: PageSession, actions: PageActions, owner: DocsOwner, listing: DocsListing?, folder: DocsPage?,
    queue: DocsUploadQueue,
): DocsCreator {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    var naming by remember { mutableStateOf<String?>(null) }
    var name by remember { mutableStateOf("") }
    var designing by remember { mutableStateOf<DocsDesignKind?>(null) }
    val target = listing?.takeIf { it.writable }
    val tables = rememberTablesEnabled(session)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (target != null && uris.isNotEmpty() && session.active()) {
            actions.submitRecovering("pick", { it.refusal(session.docs("upload.failed")) }) {
                val files = uris.map { DocsPickedFile.of(resolver, it) }
                queue.add(session, target.spaceId, folder?.id, files)
            }
        }
    }
    var imported by remember { mutableStateOf<DocsSheetImported?>(null) }
    // Builds a spreadsheet from a file, and says what the file held that it cannot.
    val sheetPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (target != null && uri != null && session.active()) {
            actions.submitRecovering("import", { it.refusal(session.docs("error.spreadsheetImport")) }) {
                val file = DocsPickedFile.of(resolver, uri)
                val made = DocsApi.importSpreadsheet(session, target.spaceId, folder?.id, file)
                actions.refresh()
                imported = DocsSheetImported.of(made) { owner.address(target.spaceId, target.chain(folder) + it) }
            }
        }
    }
    // The spreadsheet being told about: the one just imported, or the oldest an upload built.
    val uploaded = queue.imports.firstOrNull()?.let { made ->
        target?.let { into -> DocsSheetImported.of(made) { owner.address(into.spaceId, into.chain(folder) + it) } }
    }
    DocsSheetImportResult(
        session, imported ?: uploaded,
        close = { if (imported != null) imported = null else queue.imports.removeAt(0) },
    ) { session.open(it) }
    fun ask(kind: String) {
        name = ""
        naming = kind
    }

    val kind = naming
    if (kind != null && target != null) {
        val isFolder = kind == "folder"
        val (heading, field, hint) = when (kind) {
            "folder" -> Triple("action.newFolder", "field.folderName", "field.titlePlaceholder")
            "spreadsheet" -> Triple(
                "ticket.newSpreadsheet", "ticket.spreadsheetTitle", "ticket.spreadsheetTitlePlaceholder",
            )
            else -> Triple("action.newDocument", "field.title", "field.titlePlaceholder")
        }
        NessieSheet(
            title = session.docs(heading),
            isPresented = true,
            onClose = { naming = null },
            confirm = NessieSheetAction(
                title = session.docs("action.create"),
                enabled = name.isNotBlank() && actions.busy == null,
                isLoading = actions.busy == "create",
            ) {
                actions.submitRecovering("create", { it.refusal(session.docs("error.actionFailed")) }) {
                    val created = DocsApi.createPage(session, target.spaceId, folder?.id, kind, name.trim())
                    naming = null
                    actions.refresh()
                    // A new document starts empty and opens where it can be written.
                    if (!isFolder) {
                        session.open(owner.address(target.spaceId, target.chain(folder) + created.id))
                    }
                }
            },
        ) {
            actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
            NessiePageMargin {
                NessieFormField(session.docs(field), isRequired = true) {
                    NessieTextField(name, { name = it }, session.docs(hint))
                }
            }
        }
    }

    designing?.let { design ->
        if (target == null) return@let
        val beside = target.pages.filter { it.parentId == folder?.id.orEmpty() }.mapTo(mutableSetOf()) { it.title }
        DocsDesignCreate(
            session, design, { DocsDesignPlace(target.spaceId, folder?.id, beside) }, close = { designing = null },
        ) { made ->
            designing = null
            actions.refresh()
            // The person arrives at the page as the designer begins. One it was not asked for stays in the folder,
            // with the reason.
            if (made.asked) session.open(owner.address(target.spaceId, target.chain(folder) + made.pageId))
            else actions.submit("design", session.docs("design.notAsked")) { throw PageFailure("NOT_ASKED") }
        }
    }

    if (target == null) return DocsCreator(emptyList(), null)
    return DocsCreator(
        listOfNotNull(
            NessieMenuItem(session.docs("action.newFolder"), NessieIconName.FolderPlus) { ask("folder") },
            NessieMenuItem(session.docs("ticket.newSpreadsheet"), NessieIconName.FileSpreadsheet) {
                ask("spreadsheet")
            },
            NessieMenuItem(session.docs("action.newTable"), NessieIconName.Database) {
                val project = owner.projectId ?: target.tableProjectId
                session.open(newTableAddress(project))
            }.takeIf { tables },
            NessieMenuItem(session.docs("action.importSpreadsheet"), NessieIconName.FileSpreadsheet) {
                sheetPicker.launch(docsSheetTypes)
            },
            NessieMenuItem(session.docs("design.website.title"), NessieIconName.Globe) {
                designing = DocsDesignKind.Website
            },
            NessieMenuItem(session.docs("wireframe.new"), NessieIconName.Shapes) {
                designing = DocsDesignKind.Wireframe
            },
            NessieMenuItem(session.docs("action.uploadFiles"), NessieIconName.Upload) {
                picker.launch(arrayOf("*/*"))
            },
        ),
        newDocument = { ask("document") },
        newFolder = { ask("folder") },
    )
}
