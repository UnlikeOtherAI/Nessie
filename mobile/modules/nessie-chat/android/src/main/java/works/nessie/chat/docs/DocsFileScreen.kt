package works.nessie.chat

import android.content.ClipData
import android.content.Intent
import android.text.format.Formatter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** A file kept in Documents: played here, opened with the app's viewers or the system's, shared, saved, replaced. */
@Composable
internal fun DocsFileScreen(session: PageSession, page: DocsPage, pin: DocsPin?, changed: () -> Unit) {
    val context = LocalContext.current
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    val kind = DocsFileKind.of(page.title)
    // The version the address names, with its draft revision, so a draft that has since changed is not shown.
    val exact = pin?.let {
        readPage("docs-version:${page.id}:${it.versionId}:${it.draftRevision}", actions.version) {
            DocsApi.version(session, page.id, it)
        }
    }
    val version = if (exact == null) page.shown else exact.value
    var writable by remember { mutableStateOf(false) }
    LaunchedEffect(page.id) {
        // One saved version is only read, never changed.
        writable = pin == null && try {
            DocsApi.canEdit(session, page)
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            // Not knowing is not permission: the screen stays a reader's.
            false
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) {
            actions.submitRecovering("version", { it.refusal(session.docs("error.versionUpload")) }) {
                DocsApi.uploadVersion(session, page, DocsPickedFile.of(context.contentResolver, uri))
                changed()
            }
        }
    }
    val acting = remember { DocsActionState() }
    val mayTell = rememberMayTellAgents(session, page.spaceId)
    val tables = rememberTablesEnabled(session)
    // The web, too, draws no page longer than this and offers it as a file.
    val drawnWeb = kind == DocsFileKind.Web && (page.sizeBytes.toLongOrNull() ?: 0) <= WEB_FILE_LIMIT
    val edits = writable && drawnWeb && DocsFileNames.isEditableWeb(page)
    // A web page is there to be looked at, so it has the screen, and what else is known about it is in its details.
    val pageFirst = drawnWeb && pin == null && version != null
    val code = remember(page.id) { mutableStateOf(false) }
    var detailed by remember { mutableStateOf(false) }
    val menu = buildList {
        if (pageFirst) add(NessieMenuItem(session.docs("action.details"), NessieIconName.List) { detailed = true })
        if (writable) {
            add(NessieMenuItem(session.docs("action.uploadNewVersion"), NessieIconName.Upload) {
                picker.launch(arrayOf("*/*"))
            })
        }
        if (tables && docsImportable(page.title)) {
            add(NessieMenuItem(session.docs("action.makeTable"), NessieIconName.Database) {
                session.open(tableImportAddress(page))
            })
        }
        val source = if (pin == null) page.latestVersion else version
        val format = docsBatchFormat(page.title)
        if (source != null && format != null) {
            // The web's two names: a workbook's button reads "Process rows", other files' menu row names the job.
            val label = if (format == "xlsx") session.docs("action.processRows")
                else session.docs("action.processWithBatchJob")
            add(NessieMenuItem(label, NessieIconName.Rows) {
                session.open(batchJobAddress(page, source, format))
            })
        }
        addAll(page.rowActions(session, writable, mayTell) { acting.request = it })
    }
    val size = page.sizeBytes.toLongOrNull()?.let { Formatter.formatFileSize(context, it) }.orEmpty()

    // A version another person saved is read as soon as they are done.
    var typing by remember { mutableStateOf(false) }
    val presence = rememberDocsPresence(session, page.id, typing) { changed() }
    // One saved version stays as it was.
    val live = rememberLiveDraft(session, presence, page.id, follows = pin == null)
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                page.title,
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = listOf(menu),
            )
        },
        onRefresh = { changed() },
        floating = if (pageFirst && edits && !code.value) {
            {
                // The designer changes the page; this person says how. Words typed here are saved as the screen goes.
                NessieFAB(NessieIconName.Message, session.docs("wireframe.edit"), {
                    actions.submitRecovering("designer", { it.refusal(session.docs("wireframe.chatError")) }) {
                        session.open(DocsDesignChats.open(session, page))
                    }
                }, title = session.docs("wireframe.edit"))
            }
        } else {
            null
        },
    ) {
        if (pageFirst && version != null) {
            actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
            DocsActions(session, acting) { gone -> if (gone) session.emit("back") else changed() }
            // Whoever changes the source has to know who else is in it.
            if (code.value) DocsPresenceSection(session, presence.peers)
            DocsWebView(session, page, version, edits, code, live, { typing = it }, changed)
            return@NessieScreen
        }
        NessieSection {
            NessieListRow(
                page.title, subtitle = projDetails(size, session.copy.date(page.updatedAt)).ifEmpty { null },
                leading = NessieRowLeading.Icon(page.icon, page.tone),
            )
        }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        DocsPresenceSection(session, presence.peers)
        var creating by remember(page.id) { mutableStateOf<String?>(null) }
        DocsWikilinkCreate(session, page.spaceId, creating) { creating = null }
        DocsActions(session, acting) { gone -> if (gone) session.emit("back") else changed() }
        DocsReviewNotices(session, page, writable, open = { destination ->
            if (destination is DocsDestination.Address) session.open(destination.path)
        }, publish = { acting.request = DocsRequest.Publish(page) })
        if (version == null) {
            when {
                exact == null -> NessieEmptyState(session.docs("state.noContent"), icon = NessieIconName.Document)
                exact.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
                else -> NessiePageMargin {
                    NessieNotice(session.docs("version.unavailable"), tone = NessieTone.Danger)
                }
            }
            return@NessieScreen
        }
        if (pin != null) {
            NessiePageMargin {
                NessieText(
                    session.docs("versions.number", "number" to version.number),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
                )
            }
        }
        val path = DocsApi.downloadPath(page, version)
        if (drawnWeb) NessiePageMargin { NessieNotice(session.docs("web.differs"), tone = NessieTone.Info) }
        if (kind == DocsFileKind.Web || kind == DocsFileKind.Drawing) {
            DocsSaveAndShare(session, actions, page, path, saver)
        } else {
            NessiePageMargin {
                PageAttachment(session, actions, page.title, path, page.mime, saver, player = MediaInline())
            }
        }
        val follow: (DocsDestination) -> Unit = { destination ->
            if (destination is DocsDestination.Address) session.open(destination.path)
        }
        if (writable) DocsFileTools(session, page, follow, changed)
        when (kind) {
            DocsFileKind.Archive -> DocsArchiveSection(session, page, version, writable, changed)
            DocsFileKind.Markdown -> DocsMarkdownFile(session, path, version.id) { creating = it }
            DocsFileKind.Web -> if (drawnWeb) {
                DocsWebView(session, page, version, edits, code, live, { typing = it }, changed)
            } else {
                DocsSourceView(session, page, path, version)
            }
            DocsFileKind.Drawing -> DocsDrawingView(session, page, path, version)
            DocsFileKind.Other -> Unit
        }
        if (page.title.endsWith(".xlsx", ignoreCase = true)) {
            DocsWorkbookSection(session, page, version, writable, save = saver, changed = changed)
        }
        if (docsReadableOffered(page)) DocsReadablePreview(session, page, version)
        DocsAttachments(session, page, writable)
        val handler = LocalUriHandler.current
        DocsExtras(session, page, writable, open = { destination ->
            when (destination) {
                is DocsDestination.Address -> session.open(destination.path)
                is DocsDestination.External -> actions.submit("link", session.docs("error.actionFailed")) {
                    if (!session.follow(destination.href)) handler.openUri(destination.href)
                }
                is DocsDestination.CreatePage -> creating = destination.title
            }
        }, changed = changed)
    }
    if (detailed && version != null) {
        DocsDesignDetails(session, page, presence.peers, writable, changed, close = { detailed = false }) { open ->
            DocsWebAbout(session, page, version, writable, open) { gone ->
                detailed = false
                if (gone) session.emit("back") else changed()
            }
        }
    }
}

/** A file the app will not draw can still leave it: saved, or handed to another app. */
@Composable
internal fun DocsSaveAndShare(
    session: PageSession, actions: PageActions, page: DocsPage, path: String, save: (String, String) -> Unit,
) {
    val context = LocalContext.current
    NessiePageMargin {
        NessieButtonRow {
            NessieButton(session.docs("action.download"), { save(path, page.title) }, enabled = actions.busy == null)
            NessieButton(session.docs("action.share"), {
                actions.submit("share", session.docs("error.fileLoad")) {
                    val file = pageCacheFile(session.download(path, page.title), context.cacheDir)
                    val uri = FileProvider.getUriForFile(
                        context, "${context.packageName}.FileSystemFileProvider", file,
                    )
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = page.mime.ifEmpty { "application/octet-stream" }
                        putExtra(Intent.EXTRA_STREAM, uri)
                        clipData = ClipData.newRawUri(page.title, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    if (session.active()) context.openSystemChooser(intent, page.title)
                }
            }, enabled = actions.busy == null)
        }
    }
}

/** A Markdown file drawn like a document, from the bytes that are stored. */
@Composable
private fun DocsMarkdownFile(session: PageSession, path: String, versionId: String, create: (String) -> Unit) {
    val cache = LocalContext.current.cacheDir
    val handler = LocalUriHandler.current
    val actions = rememberActions()
    val read = readPage("docs-markdown:$versionId", actions.version) {
        session.previewAttachment(path, cache, 1_000_000L) { file ->
            withContext(Dispatchers.Default) { DocsContent.read(file.readText()) }
        }
    }
    val content = read.value
    when {
        content != null -> NessiePageMargin {
            DocsBlocks(session, content.blocks) { destination ->
                when (destination) {
                    is DocsDestination.Address -> session.open(destination.path)
                    is DocsDestination.External -> actions.submit("link", session.docs("error.actionFailed")) {
                        if (!session.follow(destination.href)) handler.openUri(destination.href)
                    }
                    is DocsDestination.CreatePage -> create(destination.title)
                }
            }
        }
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        else -> NessieErrorState(session.docs("error.fileLoad"), onRetry = actions::refresh)
    }
}

@Composable
private fun DocsArchiveSection(
    session: PageSession, page: DocsPage, version: DocsVersion, writable: Boolean, extracted: () -> Unit,
) {
    val actions = rememberActions()
    var entry by remember { mutableStateOf<Pair<String, JSONObject>?>(null) }
    var toast by remember { mutableStateOf(false) }
    val read = readPage("docs-archive:${version.id}", actions.version) { DocsApi.archive(session, page, version) }
    if (writable) {
        NessiePageMargin {
            NessieButton(
                session.docs("action.unarchive"),
                {
                    actions.submitRecovering("unarchive", { it.refusal(session.docs("error.unarchive")) }) {
                        DocsApi.unarchive(session, page, version)
                        toast = true
                        extracted()
                    }
                },
                icon = NessieIconName.Unfold, fullWidth = true, isLoading = actions.busy == "unarchive",
            )
        }
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (toast) NessiePageMargin { NessieNotice(session.docs("toast.unarchived"), tone = NessieTone.Success) }
    val archive = read.value
    when {
        archive == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        archive == null -> NessieErrorState(session.docs("archive.error"), onRetry = actions::refresh)
        archive.optBoolean("tooLarge") -> NessiePageMargin { NessieNotice(session.docs("archive.tooLarge")) }
        else -> NessieSection(title = session.docs("archive.title")) {
            val context = LocalContext.current
            archive.rows("entries").filterNot { it.optBoolean("isDirectory") }.forEach { item ->
                val name = item.text("name")
                NessieListRow(
                    name, subtitle = Formatter.formatFileSize(context, item.optLong("size")),
                    leading = NessieRowLeading.Icon(
                        if (item.optBoolean("isText")) NessieIconName.FileText else NessieIconName.File,
                        NessieTone.Neutral,
                    ),
                    onClick = if (!item.optBoolean("isText")) {
                        null
                    } else {
                        {
                            actions.submitRecovering("entry", { it.refusal(session.docs("archive.error")) }) {
                                entry = name to DocsApi.archiveEntry(session, page, version, name)
                            }
                        }
                    },
                )
            }
        }
    }
    entry?.let { (name, content) ->
        NessieSheet(title = name, isPresented = true, onClose = { entry = null }, size = NessieSheetSize.Large) {
            if (content.optBoolean("truncated")) {
                NessiePageMargin { NessieNotice(session.docs("archive.truncated")) }
            }
            NessiePageMargin { NessieText(content.text("text"), selectable = true) }
        }
    }
}
