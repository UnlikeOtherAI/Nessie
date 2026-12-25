package works.nessie.chat

import android.content.ClipData
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import org.json.JSONObject
import works.nessie.ui.*

private data class FamilySafeOpen(val name: String, val path: String, val kind: PreviewKind)

/**
 * The important papers: the parents' project documents. A copy made for another app to open is
 * deleted when the Safe is left.
 */
@Composable
internal fun FamilySafeDocuments(
    session: PageSession, actions: PageActions, projectId: String, say: (String) -> Unit,
) {
    val context = LocalContext.current
    val files = familyUncachedRead(projectId, actions.version) {
        session.familySafeFiles(projectId, context.cacheDir)
    }
    var preview by remember { mutableStateOf<FamilySafeOpen?>(null) }
    val copies = remember { mutableListOf<java.io.File>() }
    var renaming by remember { mutableStateOf<DocsPage?>(null) }
    var title by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf<DocsPage?>(null) }
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("safe.documents.$key", *values)
    fun write(id: String, failure: () -> String, run: suspend () -> Unit) {
        actions.submitRecovering(id, { _ -> say(failure()); "" }) {
            run()
            actions.refresh()
        }
    }
    DisposableEffect(Unit) { onDispose { copies.forEach { it.delete() } } }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val spaceId = files.value?.spaceId
        if (uri != null && spaceId != null && session.active()) {
            var name = ""
            write("family-safe-upload", { word("uploadFailed", "file" to name) }) {
                val file = DocsPickedFile.of(context.contentResolver, uri)
                name = file.name
                DocsApi.uploadFile(session, spaceId, null, file)
            }
        }
    }

    fun open(page: DocsPage) {
        val version = page.latestVersion ?: return
        val path = DocsApi.downloadPath(page, version)
        val kind = attachmentPreviewKind(page.mime, page.title)
        if (kind != null) {
            preview = FamilySafeOpen(page.title, path, kind)
            return
        }
        actions.submitRecovering("family-safe-open", { _ -> say(word("error")); "" }) {
            val file = pageCacheFile(session.download(path, page.title), context.cacheDir)
            copies += file
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
            val type = page.mime.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
            intent.clipData = ClipData.newRawUri(page.title, uri)
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (session.active()) context.openSystemChooser(intent, page.title)
        }
    }

    val value = files.value
    if (value == null) {
        if (files.failed) NessieErrorState(word("error"), onRetry = { actions.refresh() })
        else NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        return
    }
    if (value.writable) NessiePageMargin {
        val uploading = actions.busy == "family-safe-upload"
        NessieButton(
            word(if (uploading) "uploading" else "upload"), { picker.launch(arrayOf("*/*")) },
            icon = NessieIconName.Upload, variant = NessieButtonVariant.Primary, fullWidth = true,
            isLoading = uploading, enabled = actions.busy == null,
        )
    }
    if (value.pages.isEmpty()) {
        NessieEmptyState(word("empty"), icon = NessieIconName.Document)
    } else NessieSection(title = word("label")) {
        value.pages.forEach { page ->
            key(page.id) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NessieListRow(
                        page.title, Modifier.weight(1f), subtitle = word("open"),
                        leading = NessieRowLeading.Icon(NessieIconName.Document),
                        onClick = { open(page) },
                    )
                    if (value.writable) NessieMoreButton(
                        listOf(
                            listOf(
                                NessieMenuItem(word("rename"), NessieIconName.Pencil) {
                                    title = page.title
                                    renaming = page
                                },
                                NessieMenuItem(word("remove"), NessieIconName.Trash, destructive = true) {
                                    removing = page
                                },
                            ),
                        ),
                    )
                }
            }
        }
    }

    preview?.let {
        ScopedAttachmentPreview(session, it.name, it.path, it.kind, { preview = null })
    }
    val renamed = renaming
    NessieSheet(
        title = word("renameTitle"),
        isPresented = renamed != null,
        onClose = { renaming = null },
        confirm = NessieSheetAction(word("save"), enabled = title.isNotBlank() && actions.busy == null) {
            val page = renamed ?: return@NessieSheetAction
            renaming = null
            write("family-safe-rename", { word("renameFailed") }) {
                val body = JSONObject().put("title", title.trim().take(200))
                session.fenced("/api/v1/knowledge/pages/${segment(page.id)}", "PATCH", body, page.revision)
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(word("name"), isRequired = true) {
                NessieTextField(title, { title = it }, "", maxLength = 200)
            }
        }
    }
    val asked = removing
    NessieConfirm(
        isPresented = asked != null,
        title = word("removeTitle", "file" to asked?.title.orEmpty()),
        confirmTitle = word("remove"),
        cancelTitle = word("keep"),
        message = word("removeBody"),
        onConfirm = {
            val page = asked ?: return@NessieConfirm
            write("family-safe-delete", { word("removeFailed", "file" to page.title) }) {
                DocsApi.delete(session, page.id)
            }
        },
        onDismiss = { removing = null },
    )
}
