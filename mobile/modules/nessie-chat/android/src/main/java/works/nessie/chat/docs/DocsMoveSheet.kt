package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.*

/**
 * Picks where pages go: a space, then a folder in it. Says who will read them there before anything is sent.
 * [moved] is told whether the pages left where they were.
 */
@Composable
internal fun DocsMoveSheet(session: PageSession, pages: List<DocsPage>, close: () -> Unit, moved: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    var spaces by remember { mutableStateOf<List<DocsDestinationSpace>>(emptyList()) }
    var space by remember { mutableStateOf<DocsDestinationSpace?>(null) }
    var folders by remember { mutableStateOf<List<DocsPage>>(emptyList()) }
    var trail by remember { mutableStateOf<List<DocsPage>>(emptyList()) }
    var sourceWritable by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf<String?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    val sourceId = pages.firstOrNull()?.spaceId.orEmpty()

    fun load(run: suspend () -> Unit) {
        scope.launch {
            loading = true
            try {
                failure = null
                run()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = error.refusal(session.docs("error.actionFailed"))
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(Unit) {
        load {
            spaces = DocsApi.destinations(session)
            sourceWritable = DocsApi.canWrite(session, sourceId)
        }
    }

    /** A large transfer runs as a job; the sheet stays until it ends. Closing it leaves the job running. */
    suspend fun follow(job: String, operation: String, into: DocsDestinationSpace): Boolean {
        val verb = "verb" to session.docs(if (operation == "move") "move.verbMove" else "move.verbCopy")
        val count = "count" to session.docsCount("delete.items", pages.size)
        progress = session.docs("move.runningPlain", verb, count)
        while (true) {
            delay(2_000)
            val found = DocsApi.transferState(session, job)
            if (found.status == "done") return true
            if (found.status == "failed") {
                progress = null
                failure = session.docs(
                    if (operation == "move") "move.failedMove" else "move.failedCopy",
                    "reason" to session.docs("move.unknownReason"), "done" to found.done,
                    "total" to found.total, "source" to into.name,
                )
                return false
            }
            progress = session.docs("move.running", verb, count, "done" to found.done, "total" to found.total)
        }
    }

    fun send(operation: String, into: DocsDestinationSpace, parent: String) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            try {
                if (into.id == sourceId) {
                    for (page in pages.filter { it.parentId != parent }) DocsApi.move(session, page, parent)
                    moved(true)
                    return@launch
                }
                val job = DocsApi.transfer(session, operation, pages.map { it.id }, into.id, parent)
                if (job == null || follow(job, operation, into)) moved(operation == "move")
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = moveRefusal(session, error)
            } finally {
                busy = false
            }
        }
    }

    NessieSheet(session.docs("action.moveOrCopy"), isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        progress?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Info) } }
        val into = space
        when {
            loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            into == null -> NessieSection(title = session.docs("move.spaces")) {
                for (found in spaces) {
                    NessieListRow(
                        found.name, leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = {
                            load {
                                folders = DocsApi.pages(session, found.id).filter { it.isFolder }
                                trail = emptyList()
                                space = found
                            }
                        },
                    )
                }
            }
            else -> {
                val parent = trail.lastOrNull()?.id.orEmpty()
                val moving = pages.mapTo(mutableSetOf()) { it.id }
                NessieSection(title = trail.lastOrNull()?.title ?: into.name) {
                    val above = when {
                        trail.size > 1 -> trail[trail.size - 2].title
                        trail.isEmpty() -> session.docs("move.spaces")
                        else -> into.name
                    }
                    NessieListRow(
                        above, leading = NessieRowLeading.Icon(NessieIconName.ChevronLeft, NessieTone.Neutral),
                        onClick = { if (trail.isEmpty()) space = null else trail = trail.dropLast(1) },
                    )
                    // Without the pages being moved: nothing goes into itself.
                    folders.filter { it.parentId == parent && it.id !in moving }
                        .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title })
                        .forEach { folder ->
                            NessieListRow(
                                folder.title,
                                leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { trail = trail + folder },
                            )
                        }
                }
                DocsMoveConfirm(
                    session, pages, into, sameSpace = into.id == sourceId, canMove = sourceWritable,
                    somethingMoves = into.id != sourceId || pages.any { it.parentId != parent }, busy = busy,
                ) { send(it, into, parent) }
            }
        }
    }
}

@Composable
private fun DocsMoveConfirm(
    session: PageSession, pages: List<DocsPage>, into: DocsDestinationSpace, sameSpace: Boolean, canMove: Boolean,
    somethingMoves: Boolean, busy: Boolean, send: (String) -> Unit,
) {
    if (!sameSpace) {
        NessiePageMargin { NessieNotice(into.audience(session, pages.size), tone = NessieTone.Info) }
        val shares = pages.sumOf { it.value.optInt("shareCount") }
        if (shares > 0) {
            NessiePageMargin {
                NessieNotice(session.docsCount("move.sharingEnds", shares), tone = NessieTone.Warning)
            }
        }
    }
    if (canMove) {
        NessiePageMargin {
            NessieButton(
                session.docs("action.moveHere"), { send("move") }, variant = NessieButtonVariant.Primary,
                fullWidth = true, isLoading = busy, enabled = somethingMoves,
            )
        }
    }
    // The server copies only into another space.
    if (!sameSpace) {
        NessiePageMargin {
            NessieButton(session.docs("action.copyHere"), { send("copy") }, fullWidth = true, isLoading = busy)
        }
    }
}
