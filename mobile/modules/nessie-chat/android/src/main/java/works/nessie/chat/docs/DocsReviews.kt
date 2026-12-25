package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The newest review a document trigger started for a page, as the web's row badge says it. */
internal class DocsReview(session: PageSession, value: JSONObject) {
    val label = session.docs(
        if (value.text("state") == "reviewed") "review.reviewed" else "review.sent",
        "agent" to value.obj("agent").text("name"), "version" to value.optInt("versionNumber"),
    )

    /** The address of the thread it happened in; null when this person may not open it. */
    val threadPath: String? = value.optJSONObject("thread")?.let {
        "/channels/${segment(it.text("channelId"))}/threads/${segment(it.text("id"))}"
    }
}

/** A draft an agent wrote that no person has published. */
internal val DocsPage.isAgentDraft: Boolean get() = status == "draft" && latestVersion?.authorType == "agent"

/** The reviews of at most the first hundred documents and files, by page. A reader who may not ask has none. */
internal suspend fun DocsApi.reviews(
    session: PageSession, spaceId: String, pages: List<DocsPage>,
): Map<String, DocsReview> {
    val ids = pages.filter { it.kind == "document" || it.kind == "file" }.take(100).map { it.id }.sorted()
    if (ids.isEmpty()) return emptyMap()
    val path = "/api/v1/knowledge/spaces/${segment(spaceId)}/document-triggers?pageIds=" +
        segment(ids.joinToString(","))
    return try {
        session.get(path).rows("reviews").associate { it.text("pageId") to DocsReview(session, it) }
    } catch (error: PageFailure) {
        if (!error.accessLost || error.code == "HTTP_401") throw error
        emptyMap()
    }
}

/** Above a page: an agent's draft waiting for a person, and the newest review of it. */
@Composable
internal fun DocsReviewNotices(
    session: PageSession, page: DocsPage, writable: Boolean,
    open: (DocsDestination) -> Unit,
    /** Called after a comment was written. */
    discussed: () -> Unit = {},
    publish: (() -> Unit)? = null,
) {
    var review by remember(page.id) { mutableStateOf<DocsReview?>(null) }
    var failure by remember(page.id) { mutableStateOf<String?>(null) }
    var commenting by remember(page.id) { mutableStateOf(false) }
    LaunchedEffect(page.id, page.revision) {
        try {
            review = DocsApi.reviews(session, page.spaceId, listOf(page))[page.id]
            failure = null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("error.documentLoad"))
        }
    }
    val buttons = Modifier.padding(top = NessieSpace.s8)
    if (page.isAgentDraft) {
        NessiePageMargin {
            NessieNotice(
                session.docs("review.agentDraft"), title = session.docs("badge.agentDraft"), tone = NessieTone.Info,
            ) {
                if (writable) {
                    Row(buttons, horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                        NessieButton(session.docs("review.requestChanges"), { commenting = true })
                        if (page.canPublish && publish != null) {
                            NessieButton(
                                session.docs("action.publish"), publish, variant = NessieButtonVariant.Primary,
                            )
                        }
                    }
                }
            }
        }
    }
    review?.let { shown ->
        NessiePageMargin {
            NessieNotice(shown.label, tone = NessieTone.Info) {
                shown.threadPath?.let { path ->
                    NessieButton(
                        session.docs("review.openThread"), { open(DocsDestination.Address(path)) }, buttons,
                    )
                }
            }
        }
    }
    failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (commenting) {
        NessieSheet(
            session.docs("comments.title"), isPresented = true, onClose = { commenting = false },
            size = NessieSheetSize.Large,
        ) { DocsComments(session, page, writable, changed = discussed) }
    }
}
