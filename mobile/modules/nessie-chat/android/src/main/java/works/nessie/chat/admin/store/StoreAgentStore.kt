package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** The listing the person is adding to the team, for the install sheet. */
internal data class StoreInstallTarget(val slug: String, val name: String = "") {
    /** The sheet's heading, naming the agent and the team it joins when both are known. */
    fun title(session: AdminSession): String {
        if (name.isEmpty()) return session.adminText("agentStore.listing.addToTeam")
        val team = session.viewer.teamName
        if (team.isEmpty()) return session.adminText("agentStore.install.titleNoTeam", "name" to name)
        return session.adminText("agentStore.install.title", "name" to name, "team" to team)
    }
}

/** `/admin/agent-store`: browse the shelves, or see what you have published. */
@Composable
internal fun AgentStoreScreen(session: AdminSession) {
    var view by remember { mutableStateOf(if (session.query["view"] == "yours") "yours" else "browse") }
    var installing by remember {
        mutableStateOf(session.query["install"]?.takeIf { it.isNotEmpty() }?.let { StoreInstallTarget(it) })
    }
    var picking by remember { mutableStateOf(false) }

    AdminScreen(session.page, session.adminText("agents.list.title")) {
        StoreHomeTabs(session, "/admin/agent-store")
        StoreBlock {
            NessieSegmentedControl(
                session.adminText("agentStore.store.viewsLabel"), view, { view = it },
                listOf(
                    NessieOption("browse", session.adminText("agentStore.store.browse")),
                    NessieOption("yours", session.adminText("agentStore.store.yours")),
                ),
            )
            NessieButton(
                session.adminText("agentStore.store.publishAgent"), { picking = true },
                variant = NessieButtonVariant.Primary, fullWidth = true,
            )
        }
        if (view == "yours") StoreMineList(session) else StoreBrowse(session) { installing = it }
    }
    NessieSheet(
        session.adminText("agentStore.picker.title"), isPresented = picking, onClose = { picking = false },
        size = NessieSheetSize.Large,
    ) {
        StorePublishPicker(session) { picking = false }
    }
    val target = installing
    NessieSheet(
        target?.title(session).orEmpty(), isPresented = target != null, onClose = { installing = null },
        size = NessieSheetSize.Large,
    ) {
        if (target != null) StoreInstallForm(session, target.slug) { installing = null }
    }
}
