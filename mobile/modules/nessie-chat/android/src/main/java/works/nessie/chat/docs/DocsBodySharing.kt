package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private fun JSONObject.unset(vararg names: String) = names.all { text(it).isEmpty() }

/** The web's structural test of where sharing can apply; the server decides again on every request. */
private suspend fun docsSharingApplies(session: PageSession, page: DocsPage, writable: Boolean): Boolean {
    if (!writable || page.kind != "document" || page.status == "archived") return false
    val value = DocsApi.pageValue(session, page.id)
    if (value.text("publishedVersionId").isEmpty() || value.text("visibility") != "project") return false
    if (value.text("sensitivityTier") != "normal") return false
    if (!value.unset("privateToAgentId", "userId", "deletedAt")) return false
    val space = DocsApi.space(session, page.spaceId)
    return space.unset("ownerAgentId", "ownerUserId", "userId", "privateToAgentId", "deletedAt") &&
        space.text("visibility") == "project" && space.text("sensitivityTier") == "normal" &&
        space.text("projectId") == value.text("projectId")
}

private suspend fun DocsApi.pageValue(session: PageSession, pageId: String) =
    session.get("/api/v1/knowledge/pages/${segment(pageId)}")

/**
 * A published project document's words can be released to the project: publication alone never releases what
 * its sources restrict. The person reads exactly what would be shared before sharing it.
 */
@Composable
internal fun DocsBodySharing(
    session: PageSession, page: DocsPage, writable: Boolean, open: (DocsDestination) -> Unit,
) {
    var offered by remember(page.id) { mutableStateOf(false) }
    var shown by remember(page.id) { mutableStateOf(false) }
    LaunchedEffect(page.id, page.status, writable) {
        offered = try {
            docsSharingApplies(session, page, writable)
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            // A page or space that cannot be read offers nothing.
            false
        }
    }
    if (!offered) return
    NessiePageMargin {
        NessieButton(session.docs("body.review"), { shown = true }, icon = NessieIconName.Users, fullWidth = true)
    }
    if (shown) DocsBodyReview(session, page, open) { shown = false }
}

@Composable
private fun DocsBodyReview(
    session: PageSession, page: DocsPage, open: (DocsDestination) -> Unit, close: () -> Unit,
) {
    val actions = rememberActions()
    val path = "/api/v1/knowledge/pages/${segment(page.id)}/project-body-disclosure"
    val read = readPage("docs-body:${page.id}", actions.version) { session.get(path) }
    val review = read.value
    val title = if (review == null) {
        session.docs("body.titleUnnamed")
    } else {
        session.docs(
            "body.title", "project" to review.text("projectName"),
            "version" to review.optInt("versionNumber").toString(),
        )
    }
    fun change(write: suspend () -> Unit) {
        actions.submitRecovering("share", { it.refusal(session.docs("body.failed")) }) {
            write()
            actions.refresh()
        }
    }
    NessieSheet(title = title, isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        if (review == null) {
            if (read.loading) NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else NessieErrorState(session.docs("body.loadFailed"), onRetry = actions::refresh)
            return@NessieSheet
        }
        NessiePageMargin { NessieNotice(session.docs("body.consequence"), tone = NessieTone.Info) }
        val content = remember(review.text("contentHash")) { DocsContent.read(review.text("body")) }
        NessiePageMargin {
            DocsBlocks(session, content.blocks) { destination ->
                close()
                open(destination)
            }
        }
        val grant = review.text("grantId")
        if (grant.isEmpty()) {
            NessiePageMargin {
                NessieButton(
                    session.docs("body.share"), {
                        change {
                            val body = JSONObject()
                            for (key in listOf("versionId", "projectId", "contentHash", "basisHash")) {
                                body.put(key, review.text(key))
                            }
                            session.post(path, body)
                        }
                    },
                    variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "share",
                )
            }
        } else {
            NessiePageMargin {
                NessieNotice(
                    session.docs("body.shared", "project" to review.text("projectName")), tone = NessieTone.Success,
                )
            }
            NessiePageMargin {
                NessieButton(
                    session.docs("body.stop"), {
                        change { session.exchange("/api/v1/workflows/disclosure-grants/${segment(grant)}", "DELETE") }
                    },
                    fullWidth = true, isLoading = actions.busy == "share",
                )
            }
        }
    }
}
