package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*

internal val REVIEW_TABS = listOf("findings", "reports", "checked", "reviews")

/** How many findings the list shows before it is asked for more. */
internal const val FINDINGS_STEP = 50

/** What the review page is showing and what is ticked on it. It starts from the address's query. */
internal class ReviewView(uri: Uri) {
    var tab by mutableStateOf("findings")
        private set

    /** The review on the page; empty for the latest. */
    var reviewId by mutableStateOf("")
        private set
    var query by mutableStateOf(FindingsQuery())
        private set
    var selecting by mutableStateOf(false)
        private set
    var ticked by mutableStateOf(emptySet<String>())
        private set
    var limit by mutableIntStateOf(FINDINGS_STEP)
        private set

    init {
        read(uri)
    }

    fun read(uri: Uri) {
        fun given(name: String) = uri.getQueryParameter(name).orEmpty()
        fun known(name: String, values: List<String>) = given(name).takeIf { it in values }.orEmpty()
        tab = known("tab", REVIEW_TABS).ifEmpty { "findings" }
        reviewId = given("review")
        query = FindingsQuery(
            list = known("show", FINDING_LISTS), severity = known("severity", SEVERITIES),
            track = known("track", REVIEW_TRACKS), by = known("by", LIST_GROUPS).ifEmpty { "none" },
            group = given("in"), search = given("q"),
        )
        finishSelecting()
        limit = FINDINGS_STEP
    }

    fun showTab(next: String) {
        tab = next
        show(FindingsQuery())
        finishSelecting()
    }

    /** Another review is shown from the start: its lists and filters are not the ones on screen. */
    fun showReview(next: String) {
        reviewId = next
        showTab("findings")
    }

    /** A list holds one kind of decision, so what was ticked on another does not come along. */
    fun choose(list: String) {
        show(query.copy(list = list, group = ""))
        finishSelecting()
    }

    fun severity(value: String) = show(query.copy(severity = value, group = ""))
    fun track(value: String) = show(query.copy(track = value, group = ""))
    fun groupBy(value: String) = show(query.copy(by = value, group = ""))
    fun search(value: String) = show(query.copy(search = value))
    fun openGroup(key: String) = show(query.copy(group = key))

    fun select() {
        selecting = true
    }

    fun finishSelecting() {
        selecting = false
        ticked = emptySet()
    }

    fun tick(ids: List<String>, on: Boolean) {
        ticked = if (on) ticked + ids else ticked - ids.toSet()
    }

    fun more() {
        limit += FINDINGS_STEP
    }

    private fun show(next: FindingsQuery) {
        query = next
        limit = FINDINGS_STEP
    }
}
