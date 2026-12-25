package works.nessie.chat

import android.content.Intent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

internal fun copyText(context: Context, label: String, value: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText(label, value))
}

private class DocsSharing(
    val info: JSONObject, val names: DocsNames, val people: List<DocsPerson>,
) {
    val access: JSONObject = info.obj("access")
    val owned = access.text("mode") == "personal" && access.optBoolean("canShare")

    fun name(session: PageSession, userId: String): String =
        people.firstOrNull { it.id == userId }?.name ?: names.name(session, "user", userId)
}

/** Who can see a page. Personal documents are shared here; everything else says who decides. */
@Composable
internal fun DocsSharingContent(
    session: PageSession, page: DocsPage,
    /** Closes the sheet and goes to an address. */
    follow: (String) -> Unit,
) {
    var settings by remember(page.id) { mutableStateOf(false) }
    if (settings) {
        DocsSpaceSettings(session, page.spaceId) { follow("/knowledge-base") }
        return
    }
    val actions = rememberActions()
    val read = readPage("docs-sharing:${page.id}", actions.version) {
        val info = DocsApi.info(session, page.id)
        val owned = info.obj("access").text("mode") == "personal" && info.obj("access").optBoolean("canShare")
        DocsSharing(info, DocsNames.load(session), if (owned) DocsApi.teamPeople(session) else emptyList())
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val sharing = read.value
    when {
        sharing != null -> {
            if (sharing.owned) DocsOwnShares(session, page, sharing, actions)
            else DocsAccessReadout(
                session, sharing.info, sharing.names, follow, openSettings = { settings = true },
                leave = {
                    actions.share(session) {
                        DocsApi.unshare(session, page.id, session.route.user)
                        follow("/knowledge-base")
                    }
                },
            )
            DocsPublicLink(session, page)
            DocsInternalCopy(session, page, actions)
        }
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> NessieErrorState(session.docs("share.loadFailed"), onRetry = actions::refresh)
    }
}

private fun PageActions.share(session: PageSession, change: suspend () -> Unit) {
    submitRecovering("share", { it.refusal(session.docs("error.actionFailed")) }) {
        change()
        refresh()
    }
}

@Composable
private fun DocsOwnShares(session: PageSession, page: DocsPage, sharing: DocsSharing, actions: PageActions) {
    var level by remember { mutableStateOf("view") }
    var picking by remember { mutableStateOf(false) }
    // The person whose row was tapped.
    var changing by remember { mutableStateOf<String?>(null) }
    val shares = readPage("docs-shares:${page.id}", actions.version) { DocsApi.shares(session, page.id) }.value
        ?: run {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
            return
        }
    val subject = session.docs(
        when (page.kind) {
            "folder" -> "share.subjectFolder"
            "file" -> "share.subjectFile"
            "spreadsheet" -> "share.subjectSpreadsheet"
            else -> "share.subjectDocument"
        },
    )
    NessiePageMargin {
        NessieText(
            session.docs("share.intro", "subject" to subject),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
        )
    }
    NessiePageMargin {
        NessieSegmentedControl(
            session.docs("share.access"), level, { level = it },
            listOf(
                NessieOption("view", session.docs("share.canView")),
                NessieOption("edit", session.docs("share.canEdit")),
            ),
        )
    }
    NessiePageMargin {
        NessieButton(
            session.docs("share.addPerson"), { picking = true }, icon = NessieIconName.PersonAdd,
            fullWidth = true, isLoading = actions.busy == "share",
        )
    }
    NessieSection(title = session.docs("share.hasAccess")) {
        NessieListRow(
            sharing.name(session, session.route.user), subtitle = session.docs("share.owner"),
            leading = NessieRowLeading.Icon(NessieIconName.Person, NessieTone.Neutral),
        )
        for (share in shares) {
            val user = share.text("granteeUserId")
            NessieListRow(
                sharing.name(session, user),
                subtitle = session.docs(if (share.text("access") == "edit") "share.canEdit" else "share.canView"),
                leading = NessieRowLeading.Icon(NessieIconName.Person, NessieTone.Neutral),
                accessory = NessieRowAccessory.Chevron, onClick = { changing = user },
            )
        }
    }
    if (shares.isEmpty()) {
        NessiePageMargin {
            NessieText(
                session.docs("share.onlyYou"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
    }
    NessiePageMargin {
        NessieText(
            "${session.docs("share.openSentence")} ${session.docs("share.searchSentence")}",
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
        )
    }
    val granted = shares.mapTo(mutableSetOf()) { it.text("granteeUserId") }
    NessieSelectSheet(
        session.docs("share.addPerson"), isPresented = picking, onClose = { picking = false },
        options = sharing.people.filter { it.id != session.route.user && it.id !in granted }
            .map { NessieOption(it.id, it.name) },
        emptyTitle = session.docs("share.noPeople"), value = null as String?,
        onChange = { id -> actions.share(session) { DocsApi.share(session, page.id, id, level) } },
    )
    val user = changing
    NessieActions(
        session.docs("share.access"), isPresented = user != null, onClose = { changing = null },
        items = if (user == null) {
            emptyList()
        } else {
            listOf(
                NessieMenuItem(session.docs("share.canView"), NessieIconName.Eye) {
                    actions.share(session) { DocsApi.setShare(session, page.id, user, "view") }
                },
                NessieMenuItem(session.docs("share.canEdit"), NessieIconName.Pencil) {
                    actions.share(session) { DocsApi.setShare(session, page.id, user, "edit") }
                },
                NessieMenuItem(session.docs("share.remove"), NessieIconName.Trash, destructive = true) {
                    actions.share(session) { DocsApi.unshare(session, page.id, user) }
                },
            )
        },
    )
}

@Composable
private fun DocsInternalCopy(session: PageSession, page: DocsPage, actions: PageActions) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieButton(
            session.docs("share.copyInternal"),
            {
                actions.submitRecovering("link", { it.refusal(session.docs("error.actionFailed")) }) {
                    copyText(context, page.title, DocsApi.internalLink(session, page))
                    copied = true
                }
            },
            icon = NessieIconName.Link, fullWidth = true, isLoading = actions.busy == "link",
        )
    }
    NessiePageMargin {
        NessieButton(
            session.docs("share.shareLink"),
            {
                actions.submitRecovering("send", { it.refusal(session.docs("error.actionFailed")) }) {
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, DocsApi.internalLink(session, page))
                        putExtra(Intent.EXTRA_SUBJECT, page.title)
                    }
                    if (session.active()) context.openSystemChooser(intent, page.title)
                }
            },
            icon = NessieIconName.Share, fullWidth = true, isLoading = actions.busy == "send",
        )
    }
    if (copied) {
        NessiePageMargin { NessieNotice(session.docs("share.internalCopied"), tone = NessieTone.Success) }
    }
}
