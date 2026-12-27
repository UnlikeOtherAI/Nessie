package works.nessie.chat

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** Something a person asked to do with one or more pages of a space. */
internal sealed class DocsRequest {
    data class Rename(val page: DocsPage) : DocsRequest()
    data class Move(val pages: List<DocsPage>) : DocsRequest()
    data class Delete(val pages: List<DocsPage>) : DocsRequest()
    data class Download(val pages: List<DocsPage>) : DocsRequest()
    data class Reindex(val page: DocsPage) : DocsRequest()
    data class Publish(val page: DocsPage) : DocsRequest()
    data class Info(val page: DocsPage) : DocsRequest()

    /** The top of a space, which is no page. */
    data class SpaceInfo(val id: String, val name: String) : DocsRequest()
    data class SpaceAccess(val id: String, val settings: Boolean) : DocsRequest()
}

/** Carries out requests: the name sheet, the destination sheet, the questions before a delete, or the download. */
internal class DocsActionState {
    var request by mutableStateOf<DocsRequest?>(null)
    var failure by mutableStateOf<String?>(null)
    var preparing by mutableStateOf(false)
}

/** [changed] runs after something changed; true when the pages asked about are gone from where they were. */
@Composable
internal fun DocsActions(session: PageSession, state: DocsActionState, changed: (Boolean) -> Unit) {
    state.failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (state.preparing) NessiePageMargin { NessieNotice(session.docs("download.preparing")) }
    when (val request = state.request) {
        is DocsRequest.Rename -> DocsRename(session, state, request.page, changed)
        is DocsRequest.Move -> DocsMoveSheet(session, request.pages, close = { state.request = null }) { gone ->
            state.request = null
            changed(gone)
        }
        is DocsRequest.Delete -> key(request) { DocsDelete(session, state, request.pages, changed) }
        is DocsRequest.Download -> key(request) { DocsHandOver(session, state, request.pages) }
        is DocsRequest.Reindex -> key(request) {
            DocsPageWrite(session, state, "indexing.couldNotStart", changed) {
                DocsApi.reindex(session, request.page.id)
            }
        }
        is DocsRequest.Publish -> key(request) {
            DocsPageWrite(session, state, "error.actionFailed", changed) { DocsApi.publish(session, request.page) }
        }
        is DocsRequest.Info -> NessieSheet(
            session.docs("info.title"), isPresented = true, onClose = { state.request = null },
            size = NessieSheetSize.Large,
        ) { DocsInfoContent(session, DocsSubject.Page(request.page)) { changed(false) } }
        is DocsRequest.SpaceInfo -> NessieSheet(
            session.docs("info.title"), isPresented = true, onClose = { state.request = null },
            size = NessieSheetSize.Large,
        ) { DocsInfoContent(session, DocsSubject.Space(request.id, request.name)) }
        is DocsRequest.SpaceAccess -> NessieSheet(
            session.docs("share.menu"), isPresented = true, onClose = { state.request = null },
            size = NessieSheetSize.Large,
        ) {
            DocsSpaceAccess(session, request.id, request.settings) { address ->
                state.request = null
                session.open(address)
            }
        }
        null -> Unit
    }
}

/** A write that asks nothing more of the person. */
@Composable
private fun DocsPageWrite(
    session: PageSession, state: DocsActionState, refusal: String, changed: (Boolean) -> Unit,
    write: suspend () -> Unit,
) {
    LaunchedEffect(Unit) {
        try {
            state.failure = null
            write()
            state.request = null
            changed(false)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            state.failure = error.refusal(session.docs(refusal))
            state.request = null
        }
    }
}

internal class DocsRenameDraft(title: String) {
    var name by mutableStateOf(title)
        private set
    var saving by mutableStateOf(false)
        private set
    var failure by mutableStateOf<String?>(null)
        private set

    fun change(value: String) {
        if (saving) return
        name = value
        failure = null
    }

    suspend fun save(fallback: String, write: suspend (String) -> Unit): Boolean {
        if (saving || name.isBlank()) return false
        saving = true
        failure = null
        return try {
            write(name.trim())
            true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(fallback)
            false
        } finally {
            saving = false
        }
    }
}

@Composable
private fun DocsRename(session: PageSession, state: DocsActionState, page: DocsPage, changed: (Boolean) -> Unit) {
    val draft = remember(page.id) { DocsRenameDraft(page.title) }
    val scope = rememberCoroutineScope()
    DocsRenameSheet(session, draft, close = { if (!draft.saving) state.request = null }) {
        scope.launch {
            state.failure = null
            val saved = draft.save(session.docs("error.actionFailed")) { DocsApi.rename(session, page.id, it) }
            if (saved) {
                state.request = null
                changed(false)
            }
        }
    }
}

@Composable
private fun DocsDelete(
    session: PageSession, state: DocsActionState, pages: List<DocsPage>, changed: (Boolean) -> Unit,
) {
    var copy by remember { mutableStateOf<DocsDeleteCopy?>(null) }
    var final by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        val folder = pages.singleOrNull()?.takeIf { it.isFolder }
        copy = DocsDeleteCopy(pages, folder?.let { DocsApi.folderCount(session, it.id) })
    }
    val asked = copy ?: return
    fun delete() {
        deleting = true
        scope.launch {
            var deleted = false
            try {
                state.failure = null
                // One at a time, stopping at the first refusal, so what was deleted is what is missing.
                for (page in pages) {
                    DocsApi.delete(session, page.id)
                    deleted = true
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                state.failure = if (pages.size > 1) {
                    session.docs("delete.failed")
                } else {
                    error.refusal(session.docs("error.actionFailed"))
                }
            }
            state.request = null
            if (deleted) changed(true)
        }
    }
    if (deleting) return
    key(final) {
        var open by remember { mutableStateOf(true) }
        // The confirm button dismisses before it confirms, so the answer is read after both have run.
        var confirmed by remember { mutableStateOf(false) }
        LaunchedEffect(open, confirmed) {
            if (open) return@LaunchedEffect
            when {
                !confirmed -> state.request = null
                asked.asksTwice && !final -> final = true
                else -> delete()
            }
        }
        NessieConfirm(
            isPresented = open,
            title = asked.title(session, final),
            message = asked.message(session, final),
            confirmTitle = asked.confirm(session, final),
            cancelTitle = session.docs("action.cancel"),
            onConfirm = { confirmed = true },
            onDismiss = { open = false },
        )
    }
}

/** Fetches what was asked for and hands it to the system's share sheet. */
/** Hands a downloaded file to whichever app the person picks. */
internal fun Context.shareDocsFile(session: PageSession, file: File, mime: String) {
    val uri = FileProvider.getUriForFile(this, "$packageName.FileSystemFileProvider", file)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(file.name, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    if (session.active()) openSystemChooser(intent, file.name)
}

@Composable
private fun DocsHandOver(session: PageSession, state: DocsActionState, pages: List<DocsPage>) {
    val context = LocalContext.current
    LaunchedEffect(Unit) {
        state.failure = null
        state.preparing = true
        try {
            val prepared = DocsDownload.prepare(session, pages, context.cacheDir)
            context.shareDocsFile(session, prepared.file, prepared.mime)
        } catch (error: CancellationException) {
            throw error
        } catch (_: DocsDownload.TooLarge) {
            state.failure = session.docs("download.limit")
        } catch (error: Exception) {
            state.failure = error.refusal(session.docs("download.failed"))
        } finally {
            state.preparing = false
        }
        state.request = null
    }
}

/** The publish, rename, move, download and delete entries of a page's own menu. */
internal fun DocsPage.rowActions(
    session: PageSession, writable: Boolean, tellAgent: Boolean = false, ask: (DocsRequest) -> Unit,
): List<NessieMenuItem> = buildList {
    val page = this@rowActions
    if (writable && canPublish && latestVersion != null) {
        add(NessieMenuItem(session.docs("action.publish"), NessieIconName.Rocket) { ask(DocsRequest.Publish(page)) })
    }
    if (writable) {
        add(NessieMenuItem(session.docs("action.rename"), NessieIconName.Pencil) { ask(DocsRequest.Rename(page)) })
    }
    add(NessieMenuItem(session.docs("action.moveOrCopy"), NessieIconName.Folder) {
        ask(DocsRequest.Move(listOf(page)))
    })
    add(NessieMenuItem(session.docs("action.download"), NessieIconName.Download) {
        ask(DocsRequest.Download(listOf(page)))
    })
    add(NessieMenuItem(session.docs("info.title"), NessieIconName.Info) { ask(DocsRequest.Info(page)) })
    if (tellAgent) {
        add(NessieMenuItem(session.docs("action.tellAgent"), NessieIconName.Bot) {
            session.open(tellAgentAddress(page))
        })
    }
    if (writable && DocsBadges.failedIndexing(value)) {
        add(NessieMenuItem(session.docs("indexing.retry"), NessieIconName.Refresh) { ask(DocsRequest.Reindex(page)) })
    }
    if (writable) {
        add(NessieMenuItem(session.docs("action.delete"), NessieIconName.Trash, destructive = true) {
            ask(DocsRequest.Delete(listOf(page)))
        })
    }
}
