package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.time.Duration
import java.time.Instant
import kotlin.math.roundToLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** Every saved version of a page: what it said, who saved it, and a way to bring it back. */
@Composable
internal fun DocsVersions(
    session: PageSession, page: DocsPage, writable: Boolean, restored: () -> Unit,
) {
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    var chosen by remember { mutableStateOf<DocsVersion?>(null) }
    val read = readPage("docs-versions:${page.id}", actions.version) {
        DocsNames.load(session) to DocsApi.versions(session, page.id)
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val (names, versions) = read.value ?: run {
        if (read.loading) NessieSkeleton(variant = NessieSkeletonVariant.List)
        else NessieErrorState(session.docs("error.documentLoad"), onRetry = actions::refresh)
        return
    }
    fun savedBy(version: DocsVersion) = session.docs(
        "versions.by", "date" to session.copy.date(version.createdAt),
        "author" to names.name(session, version.authorType, version.authorId),
    )
    val version = chosen
    if (version == null) {
        if (versions.isEmpty()) NessieEmptyState(session.docs("versions.none"), icon = NessieIconName.Document)
        NessieSection {
            versions.forEach { found ->
                NessieListRow(
                    session.docs("versions.number", "number" to found.number),
                    subtitle = projDetails(savedBy(found), found.changeComment),
                    accessory = NessieRowAccessory.Chevron, onClick = { chosen = found },
                )
            }
        }
        return
    }
    NessieSection(title = session.docs("versions.number", "number" to version.number)) {
        NessieListRow(
            session.docs("versions.title"),
            leading = NessieRowLeading.Icon(NessieIconName.ChevronLeft, NessieTone.Neutral),
            onClick = { chosen = null },
        )
        NessieListRow(savedBy(version), subtitle = version.changeComment.ifEmpty { null })
    }
    if (page.kind == "file") {
        NessiePageMargin {
            NessieButton(
                session.docs("versions.download"), { saver(DocsApi.downloadPath(page, version), page.title) },
                icon = NessieIconName.Download, fullWidth = true, enabled = actions.busy == null,
            )
        }
    }
    if (writable && version.id != page.latestVersion?.id) {
        NessiePageMargin {
            NessieButton(
                session.docs("versions.restore"),
                {
                    actions.submitRecovering("restore", { it.refusal(session.docs("error.actionFailed")) }) {
                        DocsApi.restore(session, page.id, version.id)
                        restored()
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "restore",
            )
        }
    }
    if (page.kind == "document") {
        key(version.id) {
            val compared by produceState<List<DocsChange>?>(null) {
                value = withContext(Dispatchers.Default) {
                    DocsVersionDiff.changes(
                        DocsContent.read(version.body), DocsContent.read(page.latestVersion?.body.orEmpty()),
                    )
                }
            }
            compared?.let { changes ->
                NessiePageMargin { NessieCardHeader(session.docs("versions.compare")) }
                if (changes.all { it.kind == DocsChange.Kind.Same }) {
                    NessiePageMargin { NessieNotice(session.docs("versions.same"), tone = NessieTone.Info) }
                }
                NessiePageMargin { DocsComparison(session, changes) }
            }
        }
    }
}

private fun changeWords(session: PageSession, entry: JSONObject): String = when (val kind = entry.text("kind")) {
    "created" -> session.docs("activity.created", "thing" to session.docs("activity.thing"))
    "version_saved" -> session.docs("activity.version_saved", "version" to entry.optInt("versionNumber"))
    else -> session.docs("activity.$kind")
}

/** The end of the list says whether older changes are withheld or no longer kept. */
private fun closing(session: PageSession, last: JSONObject): String {
    if (last.text("end") == "unavailable") return session.docs("activity.stopped")
    if (last.text("end") != "history") return ""
    val retention = last.obj("retention")
    val line = session.docs("activity.end")
    if (retention.text("kind") != "since") return line
    val since = runCatching { Instant.parse(retention.text("at")) }.getOrNull() ?: return line
    val days = (Duration.between(since, Instant.now()).seconds / 86_400.0).roundToLong()
    return line + " " + session.docs(
        "activity.retentionSince", "days" to days, "date" to session.copy.date(retention.text("at")),
    )
}

/** What changed on a page and who changed it, newest first, a page of the history at a time. */
@Composable
internal fun DocsActivity(session: PageSession, pageId: String) {
    val scope = rememberCoroutineScope()
    var entries by remember { mutableStateOf<List<JSONObject>?>(null) }
    var last by remember { mutableStateOf(JSONObject()) }
    var names by remember { mutableStateOf(DocsNames()) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }

    suspend fun load() {
        loading = true
        failed = false
        try {
            if (entries == null) names = DocsNames.load(session)
            val found = DocsApi.activity(session, pageId, last.text("next"))
            entries = entries.orEmpty() + found.rows("entries")
            last = found
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            failed = true
        } finally {
            loading = false
        }
    }
    LaunchedEffect(pageId) { load() }

    val found = entries
    val more = last.text("next").isNotEmpty()
    if (found != null) {
        if (found.isEmpty()) NessieEmptyState(session.docs("activity.empty"), icon = NessieIconName.Document)
        NessiePageMargin {
            found.forEachIndexed { index, entry ->
                NessieTimelineItem(
                    names.actor(session, entry.obj("actor")) + " " + changeWords(session, entry),
                    meta = session.copy.date(entry.text("at")),
                    isLast = index == found.lastIndex && !more,
                )
            }
        }
        if (more) {
            NessiePageMargin {
                NessieButton(
                    session.docs("activity.showMore"), { scope.launch { load() } },
                    fullWidth = true, isLoading = loading,
                )
            }
        }
        val line = closing(session, last)
        if (line.isNotEmpty() && found.isNotEmpty()) {
            NessiePageMargin {
                NessieText(line, role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle)
            }
        }
    } else if (!failed) {
        NessieSkeleton(variant = NessieSkeletonVariant.List)
    }
    if (failed) {
        NessieErrorState(
            session.docs("activity.loadError"), layout = NessieStateLayout.Inline,
            onRetry = { scope.launch { load() } },
        )
    }
}
