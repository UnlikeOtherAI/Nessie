package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*

/** Who a chapter is about: what that person can open. */
private enum class FamilyHelpReach { Everyone, Parents, Safe, GrownUps, BeyondYoung }

/** A chapter of the family website's help page: [id] is that page's stable heading id. */
private data class FamilyHelpChapter(
    val id: String, val key: String, val reach: FamilyHelpReach = FamilyHelpReach.Everyone,
)

private val FAMILY_HELP_CHAPTERS = listOf(
    FamilyHelpChapter("starting", "starting", FamilyHelpReach.Parents),
    FamilyHelpChapter("who-is-in-a-family", "who"),
    FamilyHelpChapter("what-parents-can-see", "parents"),
    FamilyHelpChapter("about-helpers", "helpers"),
    FamilyHelpChapter("home", "home"),
    FamilyHelpChapter("chat", "chat"),
    FamilyHelpChapter("lists", "lists", FamilyHelpReach.BeyondYoung),
    FamilyHelpChapter("calendar", "calendar", FamilyHelpReach.BeyondYoung),
    FamilyHelpChapter("notes", "notes", FamilyHelpReach.BeyondYoung),
    FamilyHelpChapter("the-safe", "safe", FamilyHelpReach.Safe),
    FamilyHelpChapter("keeping-children-safe", "safety", FamilyHelpReach.GrownUps),
    FamilyHelpChapter("me", "me"),
    FamilyHelpChapter("plans", "plans", FamilyHelpReach.Parents),
)

private class FamilyHelpReader(val viewer: FamilyViewer, val keepsSafe: Boolean) {
    fun reaches(reach: FamilyHelpReach): Boolean = when (reach) {
        FamilyHelpReach.Everyone -> true
        FamilyHelpReach.Parents -> viewer.parent && !viewer.supervised
        FamilyHelpReach.Safe -> !viewer.supervised && (viewer.parent || keepsSafe)
        FamilyHelpReach.GrownUps -> !viewer.supervised
        FamilyHelpReach.BeyondYoung -> viewer.presentation != FamilyPresentation.Young
    }
}

/**
 * Only a grown-up who is not a parent has to be asked about: a member of the parents' project
 * keeps the Safe, and the API lists that project only to its members.
 */
private suspend fun PageSession.familyHelpReader(): FamilyHelpReader {
    val viewer = familyViewer()
    // When it cannot be asked, only the Safe's chapter is left out, as on the web.
    val keepsSafe = familyOptional {
        val home = if (viewer.parent || viewer.supervised) null else familyProjectId()
        home != null && projRows("/api/v1/tasks/projects").any {
            it.id != home && it.text("visibility") == "protected" && it.text("archivedAt").isEmpty() &&
                it.text("deletedAt").isEmpty()
        }
    } == true
    return FamilyHelpReader(viewer, keepsSafe)
}

/**
 * `/family/help` — how Nessie Family works, as the chapters of the family website's help page
 * (`admin/src/family/help`). Each row opens the page at its chapter, in the person's language.
 */
@Composable
internal fun FamilyHelpPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyHelpReader() }
    val browser = LocalUriHandler.current
    val page = if (session.copy.locale.language == "cs") "/cs/napoveda" else "/help"
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(
                session.famHome("help.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        val reader = read.value
        when {
            reader == null && read.failed ->
                NessieErrorState(session.famHome("me.loadFailed"), onRetry = actions::refresh)
            reader == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            else -> {
                NessiePageMargin {
                    NessieText(
                        session.famHome("help.subtitle"), role = NessieTextRole.Label,
                        color = NessieColorRole.InkMuted)
                }
                NessieSection(footer = session.famHome("help.opensSite")) {
                    FAMILY_HELP_CHAPTERS.filter { reader.reaches(it.reach) }.forEach { chapter ->
                        NessieListRow(
                            session.famHome("help.chapters.${chapter.key}.title"),
                            subtitle = session.famHome("help.chapters.${chapter.key}.line"),
                            leading = NessieRowLeading.Icon(NessieIconName.ExternalLink), subtitleLines = 3,
                            onClick = {
                                val address = Uri.parse("https://family.nessie.works$page")
                                browser.openUri(address.buildUpon().fragment(chapter.id).build().toString())
                            },
                        )
                    }
                }
            }
        }
    }
}
