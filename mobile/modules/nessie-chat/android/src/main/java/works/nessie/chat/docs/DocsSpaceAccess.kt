package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Who can see something this person does not hand out themselves, and the way to where that is decided. */
@Composable
internal fun DocsAccessReadout(
    session: PageSession, info: JSONObject, names: DocsNames,
    /** Closes the sheet and goes to an address. */
    follow: (String) -> Unit,
    /** Null for a person who may change nothing there. */
    openSettings: (() -> Unit)?,
    /** Gives back what somebody else shared. */
    leave: () -> Unit = {},
) {
    val access = info.obj("access")
    val (headline, body) = docsReadout(session, info, names)
    NessiePageMargin { NessieText(headline, role = NessieTextRole.BodyStrong) }
    if (body.isNotEmpty()) {
        NessiePageMargin { NessieText(body, role = NessieTextRole.Label, color = NessieColorRole.InkMuted) }
    }
    val mode = access.text("mode")
    val permission = if (mode == "agent" || mode == "project") {
        val read = readPageWithPolicy(session.route.owner, 0, clearOnAccessLoss = true) {
            session.get("/api/auth/me").obj("context")
        }
        read.value?.takeUnless { read.failed || read.loading }
    } else null
    when (mode) {
        "project" -> if (permission?.permitsTeamSection(session.route.team, "projects") == true &&
            access.text("projectId").isNotEmpty()) NessiePageMargin {
            NessieButton(session.docs("access.openProjectMembers"), {
                follow("/projects/${segment(access.text("projectId"))}/settings?section=people")
            }, fullWidth = true)
        }
        "agent" -> if (permission?.permitsTeamSection(session.route.team, "admin") == true &&
            access.text("agentId").isNotEmpty()) NessiePageMargin {
            NessieButton(session.docs("access.openAgent"), {
                follow("/admin/agents/${segment(access.text("agentId"))}")
            }, fullWidth = true)
        }
        "shared_to_me" -> NessiePageMargin {
            NessieButton(session.docs("access.removeFromShared"), leave, destructive = true, fullWidth = true)
        }
    }
    if (openSettings != null && (mode == "agent" || mode == "space")) NessiePageMargin {
        NessieButton(session.docs("space.settings"), openSettings, icon = NessieIconName.Settings, fullWidth = true)
    }
}

/** Who can see a space, asked at its top. The people one page is shared with are in [DocsSharingContent]. */
@Composable
internal fun DocsSpaceAccess(
    session: PageSession, spaceId: String,
    /** Whether this person may write there or decide who it is for. */
    offersSettings: Boolean,
    /** Closes the sheet and goes to an address. */
    follow: (String) -> Unit,
) {
    var settings by remember(spaceId) { mutableStateOf(false) }
    if (settings) {
        DocsSpaceSettings(session, spaceId) { follow("/knowledge-base") }
        return
    }
    val actions = rememberActions()
    val read = readPage("docs-space-access:$spaceId", actions.version) {
        DocsApi.spaceInfo(session, spaceId) to DocsNames.load(session)
    }
    val found = read.value
    when {
        found != null -> DocsAccessReadout(
            session, found.first, found.second, follow,
            openSettings = if (offersSettings) ({ settings = true }) else null,
        )
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> NessieErrorState(session.docs("share.loadFailed"), onRetry = actions::refresh)
    }
}
