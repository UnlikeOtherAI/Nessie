package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import android.text.format.Formatter
import org.json.JSONObject
import works.nessie.ui.*

private fun attachmentPath(file: JSONObject) = "/api/v1/knowledge/attachments/${segment(file.id)}"

/** The files kept with a page, as the web's drawer lists them. */
@Composable
internal fun DocsAttachments(session: PageSession, page: DocsPage, writable: Boolean) {
    val context = LocalContext.current
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    var chosen by remember { mutableStateOf<JSONObject?>(null) }
    var deleting by remember { mutableStateOf<JSONObject?>(null) }
    val path = "/api/v1/knowledge/pages/${segment(page.id)}/attachments"
    val read = readPage("docs-attachments:${page.id}", actions.version) { session.page(path).rows("data") }
    val files = read.value.orEmpty()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) {
            actions.submitRecovering("attach", { it.refusal(session.docs("upload.failed")) }) {
                val file = DocsPickedFile.of(context.contentResolver, uri)
                session.upload(file.uri.toString(), file.name, file.mime, path)
                actions.refresh()
            }
        }
    }

    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (read.failed) {
        NessiePageMargin { NessieNotice(session.docs("attachments.loadFailed"), tone = NessieTone.Warning) }
    }
    if (files.isNotEmpty() || writable) {
        NessieSection(title = session.docs("attachments.title")) {
            for (file in files) {
                val size = file.text("sizeBytes").toLongOrNull()?.let { Formatter.formatFileSize(context, it) }
                NessieListRow(
                    file.text("filename"), subtitle = size,
                    leading = NessieRowLeading.Icon(NessieIconName.Paperclip, NessieTone.Neutral),
                    accessory = NessieRowAccessory.Chevron, onClick = { chosen = file },
                )
            }
            if (writable) {
                NessiePageMargin(Modifier.padding(vertical = NessieSpace.s8)) {
                    NessieButton(
                        session.docs("attachments.add"), { picker.launch(arrayOf("*/*")) },
                        icon = NessieIconName.Upload, fullWidth = true, isLoading = actions.busy == "attach",
                    )
                }
            }
        }
    }

    chosen?.let { file ->
        NessieSheet(title = file.text("filename"), isPresented = true, onClose = { chosen = null }) {
            NessiePageMargin {
                PageAttachment(
                    session, actions, file.text("filename"), "${attachmentPath(file)}/download",
                    file.text("mime"), saver,
                )
            }
            if (writable) {
                NessiePageMargin {
                    NessieButton(
                        session.docs("action.delete"), {
                            deleting = file
                            chosen = null
                        },
                        icon = NessieIconName.Trash, destructive = true, fullWidth = true,
                    )
                }
            }
        }
    }
    NessieConfirm(
        isPresented = deleting != null,
        title = session.docs("attachments.deleteTitle"),
        confirmTitle = session.docs("action.delete"),
        cancelTitle = session.docs("action.cancel"),
        onConfirm = {
            val file = deleting
            deleting = null
            if (file != null) {
                actions.submitRecovering("detach", { it.refusal(session.docs("error.actionFailed")) }) {
                    session.exchange(attachmentPath(file), "DELETE")
                    actions.refresh()
                }
            }
        },
        onDismiss = { deleting = null },
        message = session.docs("attachments.deleteBody", "filename" to deleting?.text("filename").orEmpty()),
    )
}

/** The documents that link to this one. It takes no space when there are none. */
@Composable
internal fun DocsBacklinks(session: PageSession, pageId: String, open: (DocsDestination) -> Unit) {
    val read = readPage("docs-backlinks:$pageId", 0) {
        session.page("/api/v1/knowledge/pages/${segment(pageId)}/backlinks").rows("data")
    }
    if (read.failed) {
        NessiePageMargin { NessieNotice(session.docs("backlinks.loadFailed"), tone = NessieTone.Warning) }
    }
    val links = read.value.orEmpty()
    if (links.isEmpty()) return
    NessieSection(title = session.docs("backlinks.title")) {
        for (link in links) {
            NessieListRow(
                link.text("title"), subtitle = link.text("snippet").ifEmpty { null },
                leading = NessieRowLeading.Icon(NessieIconName.Document, NessieTone.Neutral),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    open(DocsDestination.Address("/knowledge-base/pages/${segment(link.text("pageId"))}"))
                },
            )
        }
    }
}

/** A document read in from Word says so, and gives back the file it came from. */
@Composable
internal fun DocsImportNotice(session: PageSession, page: DocsPage) {
    val metadata = page.value.obj("metadata")
    if (!metadata.optBoolean("docxImport")) return
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    val version = page.latestVersion
    val failed = actions.error != null
    NessiePageMargin {
        NessieNotice(
            session.docs(if (failed) "docx.failed" else "docx.formatting"),
            tone = if (failed) NessieTone.Warning else NessieTone.Info,
        )
    }
    if (!page.publishedReadOnly && version != null) {
        NessiePageMargin {
            NessieButton(
                session.docs("docx.download"), {
                    val name = metadata.text("docxOriginalFilename").ifEmpty { "${page.title}.docx" }
                    saver(DocsApi.downloadPath(page, version), name)
                },
                icon = NessieIconName.Download, fullWidth = true,
            )
        }
    }
}
