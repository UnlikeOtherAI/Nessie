package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private enum class FamilyHelpersTab { Mine, Add }

private class FamilyHelpersData(
    val viewer: FamilyViewer, val helpers: List<FamilyHelper>, val recruits: List<JSONObject>,
)

private suspend fun PageSession.familyHelpers(): FamilyHelpersData = coroutineScope {
    val viewer = async { familyViewer() }
    val agents = async { projRows("/api/v1/agents") }
    val recruits = async { projObj("/api/v1/agents/recruits").rows("recruits") }
    val shelf = recruits.await()
    FamilyHelpersData(viewer.await(), FamilyHelper.all(agents.await(), shelf), shelf)
}

/**
 * `/family/helpers` — the helpers the family has and, for a grown-up, the shelf to add more from
 * (`admin/src/family/helpers/FamilyHelpersPage.tsx`). A child gets no shelf.
 */
@Composable
internal fun FamilyHelpersPage(session: PageSession) {
    val actions = rememberActions()
    var tab by remember(session.route.owner) {
        mutableStateOf(
            if (session.uri.getQueryParameter("tab") == "add") FamilyHelpersTab.Add else FamilyHelpersTab.Mine)
    }
    var added by remember(session.route.owner) { mutableStateOf<String?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyHelpers() }
    InboxLive(session, "family-helpers", 120_000L, read.loading) { actions.refresh() }
    val data = read.value

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(
                session.famHome("helpers.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        when {
            data == null && read.failed ->
                NessieErrorState(session.famHome("helpers.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            else -> {
                val grownUp = !data.viewer.supervised
                if (grownUp) {
                    NessiePageMargin {
                        NessieText(
                            session.famHomeCount("helpers.subtitle", data.helpers.size + 1),
                            role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                    }
                    NessiePageMargin {
                        NessieSegmentedControl(
                            session.famHome("helpers.tabs.label"), tab, { tab = it },
                            listOf(
                                NessieOption(FamilyHelpersTab.Mine, session.famHome("helpers.tabs.mine")),
                                NessieOption(FamilyHelpersTab.Add, session.famHome("helpers.tabs.add")),
                            ))
                    }
                }
                added?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Success) } }
                if (grownUp && tab == FamilyHelpersTab.Add) {
                    FamilyHelperShelf(session, data.recruits) { message ->
                        added = message
                        tab = FamilyHelpersTab.Mine
                        actions.refresh()
                    }
                } else {
                    // Null stands for Nessie, who is always first.
                    FamilyCardGrid(listOf<FamilyHelper?>(null) + data.helpers) { helper ->
                        if (helper == null) {
                            FamilyNessieCard(session)
                        } else {
                            key(helper.id) {
                                FamilyHelperCard(session, helper, data.viewer.parent, actions::refresh)
                            }
                        }
                    }
                }
            }
        }
    }
}
