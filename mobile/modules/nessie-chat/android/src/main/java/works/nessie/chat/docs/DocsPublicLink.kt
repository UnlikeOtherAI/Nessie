package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

private class DocsLink(val value: JSONObject, val names: DocsNames) {
    val link = value.obj("link")
    val exists = link.text("url").isNotEmpty()
    val blocked = value.text("blockedBy")
    val manages = value.optBoolean("canManage")
    val download = link.obj("download")
    val limited = download.text("mode").isNotEmpty()
    val opens = exists && blocked.isEmpty() && download.opt("available") != false
}

private class DocsLinkState {
    var notice by mutableStateOf<String?>(null)
}

private fun PageActions.link(
    session: PageSession, state: DocsLinkState, done: String? = null, change: suspend () -> Unit,
) {
    state.notice = null
    submitRecovering("link", { it.refusal(session.docs("link.saveFailed")) }) {
        change()
        state.notice = done
        refresh()
    }
}

/** The link that opens a page without signing in, with its download limits for files. */
@Composable
internal fun DocsPublicLink(session: PageSession, page: DocsPage) {
    val actions = rememberActions()
    val state = remember(page.id) { DocsLinkState() }
    val read = readPage("docs-public-link:${page.id}", actions.version) {
        val value = DocsApi.publicLink(session, page.id)
        val names = if (value.obj("link").text("url").isEmpty()) DocsNames() else DocsNames.load(session)
        DocsLink(value, names)
    }
    NessieDivider()
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    state.notice?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Success) } }
    val found = read.value
    when {
        found != null -> DocsLinkControls(session, page, found, actions, state)
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> NessieErrorState(session.docs("share.loadFailed"), onRetry = actions::refresh)
    }
}

@Composable
private fun DocsLinkControls(
    session: PageSession, page: DocsPage, found: DocsLink, actions: PageActions, state: DocsLinkState,
) {
    val organization = "organization" to session.docs("link.yourOrganization")
    val busy = actions.busy == "link"
    val toggle: @Composable (String) -> Unit = { label ->
        NessieSwitchRow(
            session.docs(label), found.exists,
            onChange = { on ->
                if (!busy) {
                    actions.link(session, state) {
                        if (on) DocsApi.createPublicLink(session, page.id, null)
                        else DocsApi.stopPublicLink(session, page.id)
                    }
                }
            },
            detail = session.docs("link.anyoneDescription", organization), isBusy = busy,
        )
    }
    val offersDownloads = found.value.optBoolean("downloadOnly") || page.kind == "file"
    when {
        !found.exists && found.blocked.isEmpty() && found.manages ->
            if (offersDownloads) {
                DocsDownloadForm(session, busy) { policy ->
                    actions.link(session, state) { DocsApi.createPublicLink(session, page.id, policy) }
                }
            } else {
                toggle("link.anyone")
            }
        found.limited -> DocsLinkPolicy(session, found, busy) {
            actions.link(session, state) { DocsApi.stopPublicLink(session, page.id) }
        }
        found.manages && (found.blocked.isEmpty() || found.exists) ->
            toggle(if (found.blocked.isEmpty()) "link.anyone" else "link.keep")
        else -> {
            NessiePageMargin {
                NessieText(
                    session.docs(if (found.opens) "link.anyone" else "link.off"),
                    role = NessieTextRole.BodyStrong,
                )
            }
            NessiePageMargin {
                NessieText(
                    session.docs("link.anyoneDescription", organization),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
            }
        }
    }
    if (found.blocked.isNotEmpty()) {
        val reason = when {
            found.blocked == "policy" ->
                "${session.docs("link.blockedPolicy", organization)} ${session.docs("link.askAdmin")}"
            found.blocked == "sensitivity" -> session.docs("link.blockedSensitivity")
            page.kind == "spreadsheet" -> session.docs("link.blockedSpreadsheet")
            page.isFolder -> session.docs("link.blockedFolder")
            page.kind == "package" -> session.docs("link.blockedPackage")
            else -> session.docs("link.blockedKind")
        }
        NessiePageMargin {
            NessieNotice("${session.docs("link.blockedHeadline")} $reason", tone = NessieTone.Info)
        }
    }
    if (found.exists) {
        if (found.opens) DocsLinkAddress(session, page, found, actions, state)
        val sharer = found.names.name(session, "user", found.link.text("createdByUserId"))
        DocsFootnote(
            session.docs(
                "link.sharedByOn", "name" to sharer, "date" to session.copy.date(found.link.text("createdAt")),
            ),
        )
    }
    if (!found.manages) DocsFootnote(session.docs("link.askEditor"))
}

@Composable
private fun DocsFootnote(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted) }
}

@Composable
private fun DocsLinkPolicy(session: PageSession, found: DocsLink, busy: Boolean, stop: () -> Unit) {
    val download = found.download
    val mode = download.text("mode")
    val expires = download.text("expiresAt")
    NessiePageMargin { NessieText(session.docs("download.mode.$mode"), role = NessieTextRole.BodyStrong) }
    if (!download.isNull("remaining")) {
        NessiePageMargin {
            NessieText(session.docs("download.remaining", "total" to download.optInt("remaining")))
        }
    }
    if (expires.isNotEmpty()) {
        NessiePageMargin { NessieText(session.docs("download.ends", "date" to session.copy.date(expires))) }
    } else if (mode == "email") {
        DocsFootnote(session.docs("download.hour"))
    }
    if (download.opt("available") == false) DocsFootnote(session.docs("link.unavailable"))
    if (found.manages) {
        NessiePageMargin {
            NessieButton(session.docs("link.stop"), stop, destructive = true, fullWidth = true, isLoading = busy)
        }
    }
}

@Composable
private fun DocsLinkAddress(
    session: PageSession, page: DocsPage, found: DocsLink, actions: PageActions, state: DocsLinkState,
) {
    val context = LocalContext.current
    val url = found.link.text("url")
    NessiePageMargin {
        NessieText(url, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted, selectable = true)
    }
    NessiePageMargin {
        NessieButton(
            session.docs("link.copy"),
            {
                copyText(context, page.title, url)
                state.notice = session.docs("link.copied")
            },
            icon = NessieIconName.Copy, fullWidth = true,
        )
    }
    if (!found.limited) {
        DocsFootnote(session.docs("link.revocation"))
    } else if (found.manages) {
        DocsLinkEmail(session, found.download, actions.busy == "link") { email ->
            actions.link(session, state, done = session.docs("download.sent")) {
                DocsApi.emailPublicLink(session, page.id, email, found.link.text("createdAt"))
            }
        }
    }
}
