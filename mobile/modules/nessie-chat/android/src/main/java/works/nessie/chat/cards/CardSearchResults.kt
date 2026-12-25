package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlin.coroutines.cancellation.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val LAST_SEARCH_PAGE = 10

private data class SearchPageAt(val page: Int, val query: String, val receipt: String = "") {
    val key get() = "$page\n$query"
}

/**
 * A page of web results. The posted page is in the message; other pages and related searches are searches
 * the reader asks for, run and attributed to them.
 */
@Composable
internal fun CardSearchResults(card: ConversationCard, posted: JSONObject) {
    val t = card.t
    val message = card.message.id
    var view by remember(message) { mutableStateOf<SearchPageAt?>(null) }
    val pages = remember(message) { mutableStateMapOf<String, JSONObject>() }
    var failed by remember(message) { mutableStateOf(false) }
    var selected by remember(message) { mutableStateOf<String?>(null) }
    var evidence by remember(message) { mutableStateOf<JSONObject?>(null) }
    var question by remember(message) { mutableStateOf("") }
    val refresh = rememberActions()

    val page = view?.page ?: posted.optInt("page")
    val query = view?.query ?: posted.text("query")
    val isPosted = page == posted.optInt("page") && query == posted.text("query")
    val shown = if (isPosted) posted else view?.let { pages[it.key] }
    val canAsk = !card.message.optBoolean("requiresConfirmation")
    val loading = shown == null && !failed

    suspend fun request(target: SearchPageAt, source: JSONObject): JSONObject {
        source.put("threadId", card.threadId).put("messageId", message)
        return card.session.post("/api/v1/integrations/web-search?response=envelope", cardJson(
            "query" to target.query, "page" to target.page, "count" to posted.optInt("count"), "source" to source))
    }

    LaunchedEffect(view) {
        val target = view ?: return@LaunchedEffect
        if (isPosted || pages.containsKey(target.key)) return@LaunchedEffect
        try {
            val source = JSONObject()
            if (target.receipt.isNotEmpty()) source.put("navigationReceipt", target.receipt)
            pages[target.key] = request(target, source)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failed = true
        }
    }

    fun show(nextPage: Int, nextQuery: String) {
        val receipt = shown?.obj("pageReceipts")?.rows("navigation")
            ?.firstOrNull { it.optInt("page") == nextPage && it.text("query") == nextQuery }?.text("receipt")
        selected = null
        evidence = null
        failed = false
        view = SearchPageAt(nextPage, nextQuery, receipt.orEmpty())
    }

    fun receiptAt(search: JSONObject, index: Int) =
        search.obj("pageReceipts").optJSONArray("results")?.optString(index).orEmpty()

    @Composable
    fun editor(search: JSONObject, index: Int) {
        val url = selected ?: return
        val result = search.rows("results").getOrNull(index)
        val receipt = if (result == null) "" else receiptAt(search, index)
        val current = if (evidence == null || result == null || receipt.isEmpty()) null
            else cardJson("result" to result, "receipt" to receipt)
        key(url) {
            val paged = evidence?.let { picked ->
                PagedEvidence(picked, current, refresh.busy != null, refresh.error) {
                    if (current != null) {
                        refresh.submit("refresh", t("Couldn’t refresh the results. Your question is still here.")) {
                            evidence = current
                            val target = SearchPageAt(page, query)
                            pages[target.key] = request(target, cardJson("refreshEvidence" to current))
                            view = target
                        }
                    }
                }
            }
            val selection = cardJson(
                "kind" to "search", "messageId" to message, "url" to url, "page" to page, "query" to query)
            CardEvidenceQuestion(card, selection, question, { question = it }, paged)
        }
    }

    NessieCard {
        NessieCardHeader(query, eyebrow = t("Web search"), status = (shown ?: posted).text("provider"))
        if (shown != null) {
            SearchAnswer(card, shown)
            val rows = shown.rows("results")
            rows.forEachIndexed { index, result ->
                SearchRow(card, result)
                val receipt = receiptAt(shown, index)
                val url = result.text("url")
                if (canAsk && (isPosted || receipt.isNotEmpty())) {
                    val spoken = t("Ask about %@", result.text("title"))
                    NessieButton(t("Ask about this result"), onClick = {
                        if (selected == url) {
                            selected = null
                            evidence = null
                            question = ""
                        } else {
                            selected = url
                            evidence = if (receipt.isEmpty()) null
                                else cardJson("result" to result, "receipt" to receipt)
                        }
                    }, modifier = Modifier.semantics { contentDescription = spoken },
                        variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                        enabled = refresh.busy == null)
                }
                if (selected == url) editor(shown, index)
            }
            if (rows.isEmpty()) CardText(t("No results on this page."), color = NessieColorRole.InkMuted)
            if (selected != null && rows.none { it.text("url") == selected }) editor(shown, -1)
            val related = shown.cardStrings("related").filter(String::isNotBlank)
            if (related.isNotEmpty()) {
                CardText(t("Related searches"), color = NessieColorRole.InkMuted)
                related.forEach { next ->
                    NessieButton(next, onClick = { show(1, next) }, variant = NessieButtonVariant.Plain,
                        size = NessieButtonSize.Compact, enabled = !loading)
                }
            }
        } else if (failed) {
            NessieNotice(t("That page could not be loaded. Try again, or go back to page %@.",
                posted.optInt("page").toString()), tone = NessieTone.Danger)
            NessieButton(posted.text("query") + " · " + t("Page %lld", posted.optInt("page")),
                onClick = { show(posted.optInt("page"), posted.text("query")) })
        } else {
            CardText(t("Searching…"), color = NessieColorRole.InkMuted)
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            NessieButton(t("‹ Previous"), onClick = { show(page - 1, query) },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                enabled = shown != null && page > 1)
            CardText(t("Page %lld", page), color = NessieColorRole.InkMuted)
            NessieButton(t("Next ›"), onClick = { show(page + 1, query) },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                enabled = shown?.optBoolean("hasMore") == true && page < LAST_SEARCH_PAGE)
        }
    }
}

@Composable
private fun SearchAnswer(card: ConversationCard, search: JSONObject) {
    val panel = search.obj("knowledgePanel")
    val text = search.text("answer").ifBlank { panel.text("description") }
    if (text.isBlank()) return
    val source = search.optJSONObject("answerSource") ?: panel
    CardText(panel.text("title"))
    CardText(text)
    val url = cardExternalUrl(source.text("url")) ?: return
    CardLink(card.session, source.text("title").ifBlank { url }, url)
}

@Composable
private fun SearchRow(card: ConversationCard, result: JSONObject) {
    CardText(result.text("source"), color = NessieColorRole.InkMuted)
    val url = cardExternalUrl(result.text("url"))
    if (url != null) CardLink(card.session, result.text("title").ifBlank { url }, url)
    else CardText(result.text("title"))
    CardText(listOf(result.text("date"), result.text("snippet")).filter(String::isNotBlank).joinToString(" — "),
        color = NessieColorRole.InkMuted)
}
