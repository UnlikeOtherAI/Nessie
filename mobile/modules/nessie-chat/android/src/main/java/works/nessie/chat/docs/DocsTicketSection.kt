package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** The documents of one ticket, for the ticket sheet: its own notes and files, links, and ways to add more. */
@Composable
internal fun DocumentsOnTicket(session: PageSession, taskId: String, canEdit: Boolean) {
    val actions = rememberActions()
    val base = DocsTicketApi.path(taskId)
    val own = readPage("docs-ticket:$taskId", actions.version) {
        session.projRows("$base/pages").mapNotNull { DocsPage.of(it) }
    }
    val linked = readPage("docs-ticket-links:$taskId", actions.version) { session.projRows("$base/links") }
    // The kind being named: `document` or `spreadsheet`; null while nothing is.
    var naming by remember(taskId) { mutableStateOf<String?>(null) }
    var name by remember(taskId) { mutableStateOf("") }
    var linking by remember(taskId) { mutableStateOf(false) }
    val resolver = LocalContext.current.contentResolver
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) {
            actions.submitRecovering("upload", { it.refusal(session.docs("upload.failed")) }) {
                DocsTicketApi.upload(session, taskId, DocsPickedFile.of(resolver, uri))
                actions.refresh()
            }
        }
    }

    NessieSection(title = session.docs("ticket.title")) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        val links = linked.value
        if (links == null && linked.failed) {
            NessieErrorState(
                session.docs("ticket.loadLinksError"), layout = NessieStateLayout.Inline, onRetry = actions::refresh,
            )
        }
        links.orEmpty().forEach { link ->
            DocsTicketLinkRow(session, link, canEdit, actions.busy == null) {
                actions.submit("unlink", session.docs("ticket.linkError")) {
                    DocsTicketApi.unlink(session, taskId, link.text("pageId"))
                    actions.refresh()
                }
            }
        }
        val pages = own.value
        when {
            pages != null -> {
                if (pages.isEmpty() && links?.isEmpty() == true) {
                    NessieEmptyState(session.docs("ticket.empty"), icon = NessieIconName.Document)
                }
                pages.forEach { page ->
                    NessieListRow(
                        page.title.ifEmpty { session.proj("common.activity.untitled") },
                        leading = NessieRowLeading.Icon(page.icon, NessieTone.Info),
                        accessory = NessieRowAccessory.Pill(
                            session.docs("status." + page.status.ifEmpty { "draft" }), page.tone,
                        ),
                        onClick = { session.open("/knowledge-base/pages/${segment(page.id)}") },
                    )
                }
            }
            own.initialLoading -> NessieSpinner()
            else -> NessieErrorState(
                session.docs("ticket.loadError"), layout = NessieStateLayout.Inline, onRetry = actions::refresh,
            )
        }
        if (!canEdit) return@NessieSection
        val kind = naming
        when {
            linking -> DocsTicketLinkPicker(session, taskId) { changed ->
                linking = false
                if (changed) actions.refresh()
            }
            kind != null -> {
                val sheet = kind == "spreadsheet"
                NessiePageMargin {
                    val label = session.docs(if (sheet) "ticket.spreadsheetTitle" else "ticket.noteTitle")
                    NessieFormField(label, isRequired = true) {
                        val hint = if (sheet) "ticket.spreadsheetTitlePlaceholder" else "ticket.noteTitlePlaceholder"
                        NessieTextField(name, { name = it }, session.docs(hint))
                    }
                }
                NessiePageMargin {
                    NessieButton(
                        session.docs("ticket.create"),
                        onClick = {
                            actions.submitRecovering("note", { it.refusal(session.docs("error.actionFailed")) }) {
                                val page = DocsTicketApi.create(session, taskId, name.trim(), kind)
                                naming = null
                                actions.refresh()
                                session.open("/knowledge-base/pages/${segment(page.id)}")
                            }
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true,
                        enabled = name.isNotBlank() && actions.busy == null, isLoading = actions.busy == "note",
                    )
                }
                NessieButton(
                    session.docs("action.cancel"), onClick = { naming = null },
                    variant = NessieButtonVariant.Plain, fullWidth = true,
                )
            }
            else -> {
                NessieListRow(
                    session.docs("ticket.linkExisting"),
                    leading = NessieRowLeading.Icon(NessieIconName.Link, NessieTone.Accent),
                    onClick = { linking = true },
                )
                NessieListRow(
                    session.docs("ticket.uploadFile"),
                    leading = NessieRowLeading.Icon(NessieIconName.Upload, NessieTone.Accent),
                    onClick = { if (actions.busy == null) picker.launch(arrayOf("*/*")) },
                )
                NessieListRow(
                    session.docs("ticket.newSpreadsheet"),
                    leading = NessieRowLeading.Icon(NessieIconName.FileSpreadsheet, NessieTone.Accent),
                    onClick = {
                        name = ""
                        naming = "spreadsheet"
                    },
                )
                NessieListRow(
                    session.docs("ticket.newNote"),
                    leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = {
                        name = ""
                        naming = "document"
                    },
                )
            }
        }
    }
}

@Composable
private fun DocsTicketLinkRow(
    session: PageSession, link: JSONObject, canEdit: Boolean, idle: Boolean, remove: () -> Unit,
) {
    val page = link.obj("page")
    val title = page.text("title").ifEmpty { session.docs("ticket.linkUnavailable") }
    NessieListRow(
        title,
        subtitle = if (page.id.isEmpty()) null else session.docs("ticket.linked"),
        leading = NessieRowLeading.Icon(
            if (page.text("kind") == "folder") NessieIconName.Folder else NessieIconName.Link, NessieTone.Info,
        ),
        onClick = if (page.id.isEmpty()) null else {
            { session.open("/knowledge-base/pages/${segment(page.id)}") }
        },
    )
    if (canEdit) {
        NessiePageMargin {
            NessieButton(
                session.docs("ticket.removeLink", "name" to title), onClick = remove,
                variant = NessieButtonVariant.Plain, destructive = true, enabled = idle,
            )
        }
    }
}
