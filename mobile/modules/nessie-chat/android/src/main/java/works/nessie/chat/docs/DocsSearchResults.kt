package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** One document the server found, with the words around what matched. */
internal class DocsSearchHit(val page: JSONObject, val snippet: String)

/** The most one ranked search answers with. It has no further page. */
private const val DOCS_SEARCH_LIMIT = 50

/** The server's search over what this person may read; [spaceId] keeps it to one space. */
internal suspend fun DocsApi.search(session: PageSession, query: String, spaceId: String?): List<DocsSearchHit> {
    val body = JSONObject().put("query", query).put("limit", DOCS_SEARCH_LIMIT)
    if (spaceId != null) body.put("spaceId", spaceId)
    return session.page("/api/v1/knowledge/search", body).optJSONArray("data")?.rows().orEmpty()
        .map { DocsSearchHit(it.obj("page"), it.text("snippet")) }
        .filter { it.page.id.isNotEmpty() }
}

/** Stands in place of a list while words are in its search field. */
@Composable
internal fun DocsSearchResults(
    session: PageSession, spaceId: String?, query: String, open: (JSONObject) -> Unit,
) {
    var hits by remember(spaceId) { mutableStateOf<List<DocsSearchHit>?>(null) }
    var failure by remember(spaceId) { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    LaunchedEffect(spaceId, query, revision) {
        // Waits out the typing; the next letter cancels this.
        delay(300)
        try {
            val found = DocsApi.search(session, query, spaceId)
            hits = found
            failure = null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            hits = null
            failure = error.refusal(session.docs("search.failed"))
        }
    }
    val found = hits
    val refused = failure
    when {
        refused != null -> NessieErrorState(refused, onRetry = { revision++ })
        found == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        found.isEmpty() -> NessieEmptyState(session.docs("search.none"), icon = NessieIconName.Search)
        else -> {
            NessieSection {
                found.forEach { hit ->
                    NessieListRow(
                        hit.page.text("title").ifEmpty { session.proj("common.activity.untitled") },
                        subtitle = hit.snippet.ifEmpty { session.copy.date(hit.page.text("updatedAt")) },
                        leading = NessieRowLeading.Icon(
                            DocsPage.of(hit.page)?.icon ?: NessieIconName.FileText, NessieTone.Info,
                        ),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { open(hit.page) },
                    )
                }
            }
            if (found.size >= DOCS_SEARCH_LIMIT) {
                NessiePageMargin {
                    NessieNotice(session.docs("search.capped", "shown" to found.size), tone = NessieTone.Info)
                }
            }
        }
    }
}
