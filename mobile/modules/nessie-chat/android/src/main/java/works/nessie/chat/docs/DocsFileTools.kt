package works.nessie.chat

import android.net.Uri
import android.util.Log
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The names the spreadsheet importer reads, and the ones the web edits as text. */
internal object DocsFileNames {
    private val sheets = setOf("xlsx", "csv", "tsv")
    private val texts = setOf(
        "txt", "text", "md", "markdown", "mdown", "mkd", "mdx", "csv", "tsv", "json", "jsonc", "json5", "xml",
        "yml", "yaml", "toml", "ini", "cfg", "conf", "config", "properties", "log", "diff", "patch", "srt", "vtt",
    )

    private fun ending(name: String) = name.substringAfterLast('.', "").lowercase()
    fun isSpreadsheetSource(name: String) = ending(name) in sheets
    fun isText(name: String) = ending(name) in texts

    /** An HTML file is edited beside its drawn page, unless it was made from another source. */
    fun isEditableWeb(page: DocsPage) = ending(page.title) in setOf("html", "htm") && page.latestVersion != null &&
        (page.sizeBytes.toLongOrNull() ?: 0) <= DOCS_TEXT_FILE_LIMIT &&
        page.value.obj("latestVersion").text("sourceContentHash").isEmpty()
}

/** The largest file that is edited in place, as on the web. */
private const val DOCS_TEXT_FILE_LIMIT = 5L * 1024 * 1024

/** What a person who may write can do with a file beyond replacing it: edit its words, or open it as a sheet. */
@Composable
internal fun DocsFileTools(
    session: PageSession, page: DocsPage, open: (DocsDestination) -> Unit, changed: () -> Unit,
) {
    val actions = rememberActions()
    var editing by remember(page.id) { mutableStateOf(false) }
    var imported by remember(page.id) { mutableStateOf<DocsSheetImported?>(null) }
    DocsSheetImportResult(session, imported, close = { imported = null }) { open(DocsDestination.Address(it)) }
    val editable = DocsFileNames.isText(page.title) && page.shown != null &&
        (page.sizeBytes.toLongOrNull() ?: 0) <= DOCS_TEXT_FILE_LIMIT
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (editable) {
        NessiePageMargin {
            NessieButton(
                session.docs("action.edit"), { editing = true }, icon = NessieIconName.Pencil, fullWidth = true,
            )
        }
    }
    if (DocsFileNames.isSpreadsheetSource(page.title)) {
        NessiePageMargin {
            NessieButton(
                session.docs("action.openAsSpreadsheet"), {
                    actions.submitRecovering("convert", { it.refusal(session.docs("error.spreadsheetOpen")) }) {
                        val path = "/api/v1/knowledge/pages/${segment(page.id)}/convert-to-spreadsheet"
                        imported = DocsSheetImported.of(session.post(path, JSONObject())) {
                            "/knowledge-base/pages/${segment(it)}"
                        }
                    }
                },
                icon = NessieIconName.FileSpreadsheet, fullWidth = true, isLoading = actions.busy == "convert",
            )
        }
    }
    if (editing) {
        DocsTextFileEditor(session, page) { saved ->
            editing = false
            if (saved) changed()
        }
    }
}

/** A text file's words. What is typed is held on the device until it is saved as a new version. */
@Composable
private fun DocsTextFileEditor(session: PageSession, page: DocsPage, done: (Boolean) -> Unit) {
    val context = LocalContext.current
    val actions = rememberActions()
    val drafts = remember(page.id) { DocsDraftStore(context, session.route, page.id) }
    var text by remember { mutableStateOf("") }
    var stored by remember { mutableStateOf<String?>(null) }
    // Says whether held words are newer or older than what is saved, and whether the file moved on.
    var restored by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    // The version the words were read from.
    var base by remember { mutableStateOf<DocsVersion?>(null) }
    var discarding by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val version = page.shown ?: return
    val dirty = stored != null && stored != text

    LaunchedEffect(page.id) {
        try {
            val downloaded = session.download(DocsApi.downloadPath(page, version), page.title)
            val file = pageCacheFile(downloaded, context.cacheDir)
            val read = try {
                file.readText()
            } finally {
                file.delete()
            }
            val held = drafts.read()
            val body = held?.body
            if (held != null && body != null && body != read) {
                val theirs = runCatching { java.time.Instant.parse(page.updatedAt).toEpochMilli() }.getOrNull()
                val moved = held.revision != version.draftRevision || (theirs != null && theirs > held.writtenAt)
                restored = session.docsDraftStanding(held, moved, page.updatedAt) to moved
            }
            text = body ?: read
            base = version
            stored = read
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("error.fileLoad"))
        }
    }

    fun forget() {
        try {
            drafts.clear()
        } catch (error: IllegalStateException) {
            Log.w("NessieDocs", "A held edit stayed", error)
        }
    }

    /** Keeps the words on the device, so leaving the app never loses them. */
    fun hold() {
        val read = base ?: return
        if (!dirty) return
        try {
            drafts.write(DocsDraft(read.draftRevision, System.currentTimeMillis(), body = text))
        } catch (error: IOException) {
            failure = session.docs("held.notKept")
        }
    }
    val view = LocalView.current
    val keep by rememberUpdatedState(::hold)
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_PAUSE) keep() }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }

    NessieSheet(
        title = page.title,
        isPresented = true,
        onClose = {
            if (actions.busy == null) {
                if (dirty) discarding = true else done(false)
            }
        },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            title = session.docs("action.save"),
            enabled = dirty && actions.busy == null,
            isLoading = actions.busy == "save",
        ) {
            hold()
            actions.submitRecovering("save", { it.refusal(session.docs("message.saveError")) }) {
                val written = File(context.cacheDir, "docs-edit-${segment(page.id)}")
                try {
                    written.writeText(text)
                    val file = DocsPickedFile(Uri.fromFile(written), page.title, page.mime.ifEmpty { "text/plain" })
                    DocsApi.uploadVersion(session, page, file, over = base?.file)
                } finally {
                    written.delete()
                }
                forget()
                done(true)
            }
        },
    ) {
        (failure ?: actions.error)?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        restored?.let { (line, moved) ->
            NessiePageMargin { NessieNotice(line, tone = if (moved) NessieTone.Warning else NessieTone.Info) }
        }
        if (stored == null) {
            if (failure == null) NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        } else {
            NessiePageMargin {
                NessieFormField(session.docs("field.editor")) {
                    NessieTextArea(text, { text = it }, "", minLines = 16, maxLines = 10_000)
                }
            }
        }
    }
    NessieConfirm(
        isPresented = discarding,
        title = session.docs("held.discardTitle"),
        confirmTitle = session.docs("held.discard"),
        cancelTitle = session.docs("action.cancel"),
        onConfirm = {
            discarding = false
            forget()
            done(false)
        },
        onDismiss = { discarding = false },
        message = session.docs("held.discardBody"),
    )
}
