package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Where a project's reviews live: its own page for a security project, a section of any other. */
internal fun reviewPath(projectId: String, security: Boolean): String =
    if (security) "/projects/security/${segment(projectId)}" else projPath(projectId, "architecture")

/** [access] is read for a security project only; [detail] is withheld from somebody not verified. */
private data class ReviewRead(val access: JSONObject?, val detail: JSONObject?)

/** The sheets a review page opens one at a time. */
private enum class ReviewSheet { Members, Repository, Start, Report }

/**
 * A project's reviews, read from Nessie and read again while one runs. A security project and the
 * Architecture section of any other project are both this.
 */
@Composable
internal fun ReviewWorkspace(session: PageSession, projectId: String, security: Boolean) {
    val actions = rememberActions()
    val path = "$DEEP_TEST/projects/${segment(projectId)}"
    // The address says what to show; what the reader chooses after that stays with the screen.
    val view = remember(session.route.address) { ReviewView(session.uri) }
    var sheet by remember { mutableStateOf<ReviewSheet?>(null) }
    var importing by remember { mutableStateOf<List<FindingSummary>?>(null) }
    var report by remember { mutableStateOf<JSONObject?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    var stopping by remember { mutableStateOf<String?>(null) }

    val reviewId = view.reviewId
    val read = readPageWithPolicy(projectId to reviewId, actions.version, true) {
        val access = if (security) session.projObj("$DEEP_TEST/access").obj("access") else null
        val open = access == null || access.obj("identity").text("state") == "verified"
        val query = if (reviewId.isEmpty()) "" else "?reviewId=${segment(reviewId)}"
        ReviewRead(access, if (open) session.projObj("$path$query") else null)
    }
    val detail = read.value?.detail
    val project = detail?.obj("project")
    val latest = project?.optJSONObject("review")
    val older = detail?.let(::olderReview)
    val running = reviewActive(latest)
    val canEdit = project?.optBoolean("canEdit") == true
    val findings = remember(detail) { detail?.rows("findings").orEmpty().map(FindingSummary::of) }
    val picture = remember(findings, canEdit, view.query) { FindingsPicture(findings, canEdit, view.query) }
    // A review under way is read again until it ends.
    val interval = 10_000L.takeIf { running }
    RefreshVisiblePage(session, actions.busy != null, interval = interval, refresh = actions::refresh)

    // A project of the other kind has its reviews at its own address.
    val elsewhere = project != null && project.optBoolean("security") != security
    LaunchedEffect(elsewhere) {
        if (elsewhere) session.emit("replace", reviewPath(projectId, !security))
    }

    fun change(id: String, failure: String, work: suspend () -> Unit) {
        actions.submitRecovering(id, session.deepFailure(failure)) {
            work()
            actions.refresh()
        }
    }

    fun setIgnored(ids: List<String>, ignored: Boolean, undoable: Boolean) {
        change("deep-ignore", session.proj("common.forms.actionFailed")) {
            val changed = ids.chunked(FINDINGS_PER_REQUEST).sumOf { part ->
                val body = JSONObject().put("findingIds", JSONArray(part)).put("ignored", ignored)
                session.post("$path/findings/ignore", body).optInt("changed")
            }
            view.finishSelecting()
            val said = if (ignored) "deepTest.triage.ignored" else "deepTest.triage.restored"
            toast = NessieToast(
                session.projCount(said, changed),
                actionTitle = if (undoable) session.deep("triage.undo") else null,
                onAction = if (undoable) ({ setIgnored(ids, !ignored, false) }) else null,
                id = "deep-$ignored-${System.nanoTime()}",
            )
        }
    }

    fun show(next: ReviewSheet) {
        actions.clearError()
        sheet = next
    }

    val commands = ReviewCommands(
        openFinding = { session.open("${reviewPath(projectId, security)}/findings/${segment(it)}") },
        openBoard = { session.open("/projects/${segment(projectId)}/board") },
        busy = actions.busy != null,
        showReview = view::showReview,
        control = { action, track ->
            change("deep-control", session.proj("common.forms.actionFailed")) {
                val body = JSONObject().put("action", action).put("track", track)
                session.exchange("$path/reviews/control", "POST", body)
            }
        },
        stop = { track -> stopping = track },
        fixAccess = { show(ReviewSheet.Repository) },
        start = if (canEdit) ({ show(ReviewSheet.Start) }) else null,
        openReport = { report = it },
        generateReport = { show(ReviewSheet.Report) },
    )
    val title = session.deep(if (security) "title" else "architecture.title")
    val decisions: @Composable () -> Unit = {
        DecisionBar(
            session, view, picture, actions.busy != null, createTickets = { importing = it },
            ignore = { chosen, ignored -> setIgnored(chosen.map { it.id }, ignored, true) },
        )
    }

    // A bar with nothing in it would still take the system edge from the page.
    val deciding = canEdit && latest != null && view.tab == "findings" && picture.acting(view.ticked).isNotEmpty()

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }) },
        onRefresh = { actions.refresh() },
        bottomBar = if (deciding) decisions else null,
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        if (!security) ProjectSectionTabs(session, projectId, ProjectTab.Architecture)
        val loaded = read.value
        when {
            loaded == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            loaded == null -> {
                NessieErrorState(session.proj("common.forms.actionFailed"), onRetry = actions::refresh)
                // A review that cannot be read, from an old link say, still leaves the project's latest one.
                if (reviewId.isNotEmpty()) {
                    NessiePageMargin {
                        NessieButton(
                            session.deep("reviews.showLatest"), onClick = { view.showReview("") }, fullWidth = true,
                        )
                    }
                }
            }
            detail == null || project == null -> loaded.access?.let { SecurityGate(session, it, projectId) }
            elsewhere -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else -> {
                SecurityReview(session, detail, view, picture, commands)
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
                // The first review is started from the empty page itself, which says what it does.
                if (canEdit && latest != null && !running) {
                    NessiePageMargin {
                        NessieButton(
                            session.deep("review.again"), onClick = { show(ReviewSheet.Start) }, fullWidth = true,
                        )
                    }
                }
                if (security) {
                    NessieSection {
                        NessieListRow(
                            session.proj("boardView.members", "count" to detail.optInt("memberCount")),
                            leading = NessieRowLeading.Icon(NessieIconName.Users),
                            accessory = NessieRowAccessory.Chevron, onClick = { show(ReviewSheet.Members) },
                        )
                    }
                }
            }
        }
    }

    if (detail == null || project == null) return
    stopping?.let { track ->
        val several = latest?.rows("parts").orEmpty().size > 1
        NessieConfirm(
            isPresented = true,
            title = if (several) session.deep("tracks.stop.trackTitle", "track" to session.deep("tracks.$track.label"))
            else session.deep("tracks.stop.title"),
            message = session.deep("tracks.stop.text"),
            confirmTitle = session.deep("tracks.control.cancel"),
            cancelTitle = session.proj("common.cancel"),
            onConfirm = { commands.control("cancel", track) },
            onDismiss = { stopping = null },
        )
    }
    val close = { sheet = null }
    NessieSheet(
        session.deep("access.people.title"), isPresented = sheet == ReviewSheet.Members, onClose = close,
        size = NessieSheetSize.Large,
    ) {
        SecurityMembers(session, path, detail.rows("members"), actions::refresh)
    }
    val olderId = older?.id.orEmpty()
    when (sheet) {
        ReviewSheet.Start -> StartReviewSheet(
            session, project, path,
            started = {
                sheet = null
                view.showReview("")
                actions.refresh()
            },
            close = close,
            keepPrivate = {
                sheet = null
                session.open("/dev/deeptest")
            },
        )
        ReviewSheet.Repository -> RepositorySheet(
            session, project, path,
            saved = {
                sheet = null
                actions.refresh()
            },
            close = close,
        )
        ReviewSheet.Report -> GenerateReportSheet(
            session, (older ?: latest)?.let { reviewTracks(it, project) }.orEmpty(), actions, close,
        ) { format, track ->
            change("deep-report", session.deep("reports.generateFailed")) {
                val body = JSONObject().put("format", format)
                if (track.isNotEmpty()) body.put("track", track)
                if (olderId.isNotEmpty()) body.put("reviewId", olderId)
                session.exchange("$path/reports", "POST", body)
                sheet = null
            }
        }
        else -> Unit
    }
    ReportOpener(session, actions, path, olderId, report) { report = null }
    importing?.let { chosen ->
        ImportSheet(session, projectId, chosen, changed = actions::refresh) {
            importing = null
            view.finishSelecting()
        }
    }
}
