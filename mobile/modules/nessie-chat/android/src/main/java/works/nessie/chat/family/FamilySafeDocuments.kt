package works.nessie.chat

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private data class FamilySafeFiles(val spaceId: String, val files: List<JSONObject>)

/** The largest file the Safe takes from a phone. */
private const val SAFE_FILE_LIMIT = 50L * 1024 * 1024

private suspend fun PageSession.familySafeFiles(projectId: String): FamilySafeFiles {
    val space = post("/api/v1/knowledge/projects/${segment(projectId)}/documents", JSONObject()).id
    val pages = projRows("/api/v1/knowledge/spaces/${segment(space)}/page-summaries")
    return FamilySafeFiles(space, pages.filter {
        it.text("kind") != "folder" && it.text("status") != "archived" && it.text("deletedAt").isEmpty()
    }.sortedByDescending { it.text("updatedAt") })
}

/**
 * The Safe's documents: every file of the parents' project's documents space, newest first. A
 * picture, a PDF or a document opens in the app's own viewer from a private copy
 * (`FamilyFileOpener`); nothing of the Safe opens in a browser.
 */
@Composable
internal fun FamilySafeDocuments(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val read = familyUncachedRead(projectId, actions.version) { session.familySafeFiles(projectId) }
    val data = read.value
    val opener = remember { FamilyFileOpener() }
    var uploading by remember { mutableStateOf(false) }
    var managing by remember { mutableStateOf<JSONObject?>(null) }
    var renaming by remember { mutableStateOf<JSONObject?>(null) }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    var name by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    fun page(id: String) = "/api/v1/knowledge/pages/${segment(id)}"

    /** The newest version of a file is what opens; the page says which one that is. */
    fun open(file: JSONObject) {
        refusal = null
        val address = page(file.id)
        opener.open(
            session, context, scope, file.id, file.text("title"), file.text("mimeType"),
            failed = { refusal = session.fam("safe.documents.error") },
        ) {
            val version = session.projObj(address).obj("latestVersion").id
            if (version.isEmpty()) throw PageFailure("FILE_UNAVAILABLE")
            "$address/versions/${segment(version)}/download"
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        val space = data?.spaceId
        if (uri == null || space == null || uploading) return@rememberLauncherForActivityResult
        uploading = true
        refusal = null
        scope.launch {
            var file = ""
            try {
                val resolver = context.contentResolver
                val (title, mime) = withContext(Dispatchers.IO) {
                    val found = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                        if (it.moveToFirst()) it.getString(0) else null
                    }?.takeIf { it.isNotBlank() }
                    (found ?: uri.lastPathSegment.orEmpty()) to (resolver.getType(uri) ?: "application/octet-stream")
                }
                file = title
                session.upload(
                    uri.toString(), title, mime, "/api/v1/knowledge/spaces/${segment(space)}/files", SAFE_FILE_LIMIT)
                actions.refresh()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                refusal = session.fam("safe.documents.uploadFailed", "file" to file)
            } finally {
                uploading = false
            }
        }
    }

    when {
        data == null && read.failed -> NessieErrorState(session.fam("safe.documents.error"), onRetry = actions::refresh)
        data == null -> NessieSkeleton()
        else -> {
            NessiePageMargin {
                NessieButton(
                    session.fam(if (uploading) "safe.documents.uploading" else "safe.documents.upload"),
                    { picker.launch(arrayOf("*/*")) }, icon = NessieIconName.Upload,
                    variant = NessieButtonVariant.Primary, isLoading = uploading, enabled = !uploading)
            }
            refusal?.let { FamilyRefusalLine(it) }
            if (data.files.isEmpty()) {
                NessieEmptyState(session.fam("safe.documents.empty"), icon = NessieIconName.File)
            } else {
                NessieSection(Modifier.testTag("family.safe.documents")) {
                    data.files.forEach { file ->
                        key(file.id) {
                            val title = file.text("title")
                            NessieRowLayout(
                                leading = { NessieIcon(NessieIconName.File, color = NessieColorRole.InkSubtle) },
                                trailing = {
                                    if (opener.opening == file.id) NessieSpinner()
                                    else NessieIconButton(
                                        NessieIconName.Ellipsis,
                                        familyDetails(title, session.fam("shell.navigation.more")) ?: title,
                                        { managing = file }, size = NessieButtonSize.Compact)
                                },
                            ) {
                                NessiePressable(
                                    { open(file) }, Modifier.fillMaxWidth(), feedback = NessieFeedback.Fade,
                                    enabled = opener.opening == null,
                                ) {
                                    Column {
                                        NessieText(title)
                                        NessieText(
                                            session.fam("safe.documents.open"), role = NessieTextRole.Footnote,
                                            color = NessieColorRole.InkMuted)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    FamilyFilePreview(session, opener)

    val managed = managing
    NessieActions(managed?.text("title").orEmpty(), managed != null, { managing = null }, if (managed == null) emptyList() else listOf(
        NessieMenuItem(session.fam("safe.documents.open"), NessieIconName.Eye) {
            managing = null
            open(managed)
        },
        NessieMenuItem(session.fam("safe.documents.rename"), NessieIconName.Pencil) {
            managing = null
            name = managed.text("title")
            renaming = managed
        },
        NessieMenuItem(session.fam("safe.documents.remove"), NessieIconName.Trash, destructive = true) {
            managing = null
            removing = managed
        },
    ))

    val renamed = renaming
    NessieSheet(
        session.fam("safe.documents.renameTitle"), renamed != null, { if (!saving) renaming = null },
        confirm = NessieSheetAction(
            session.fam("safe.documents.save"), enabled = !saving && name.isNotBlank(), isLoading = saving,
        ) {
            if (renamed != null) {
                saving = true
                scope.launch {
                    // The rename names the revision the list read, so a newer change is not written over.
                    val revision = (renamed.opt("revision") as? Number)?.toLong()?.toString()
                    val done = familyTry {
                        session.exchange(
                            page(renamed.id), "PATCH", JSONObject().put("title", name.trim()), ifMatch = revision)
                    }
                    saving = false
                    renaming = null
                    if (done) actions.refresh() else refusal = session.fam("safe.documents.renameFailed")
                }
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("safe.documents.name"), isRequired = true) {
                NessieTextField(name, { name = it }, "")
            }
        }
    }

    val leaving = removing
    NessieConfirm(
        leaving != null, session.fam("safe.documents.removeTitle", "file" to leaving?.text("title").orEmpty()),
        session.fam("safe.documents.remove"), session.fam("safe.documents.keep"),
        onConfirm = {
            removing = null
            refusal = null
            if (leaving != null) scope.launch {
                if (familyTry { session.exchange(page(leaving.id), "DELETE") }) actions.refresh()
                else refusal = session.fam("safe.documents.removeFailed", "file" to leaving.text("title"))
            }
        },
        onDismiss = { removing = null },
        message = session.fam("safe.documents.removeBody"),
    )
}
