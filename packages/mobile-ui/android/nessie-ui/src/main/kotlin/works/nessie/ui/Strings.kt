package works.nessie.ui

import androidx.compose.runtime.Immutable

/** The few words components say on their own. A host sets them once, in the app's language. */
@Immutable
data class NessieStrings(
    val retry: String = "Try again",
    val loadMore: String = "Load more",
    val loading: String = "Loading",
    val cancel: String = "Cancel",
    val done: String = "Done",
    val close: String = "Close",
    val back: String = "Back",
    val clear: String = "Clear",
    val search: String = "Search",
    val more: String = "More",
    val previous: String = "Previous",
    val next: String = "Next",
    val saving: String = "Saving…",
    val saved: String = "Saved",
    val saveFailed: String = "Couldn’t save",
    val required: String = "Required",
    val show: String = "Show",
    val hide: String = "Hide",
    val remove: String = "Remove",
    val send: String = "Send",
    val decrease: String = "Decrease",
    val increase: String = "Increase",
    /** `%1$d` is the page shown and `%2$d` the number of pages. */
    val pageOf: String = "Page %1\$d of %2\$d",
    /** `%d` is the largest count a badge spells out before it shows this. */
    val countOverflow: String = "%d+",
    val hue: String = "Hue",
    val saturation: String = "Saturation",
    val lightness: String = "Lightness",
    val hexColour: String = "Hex colour",
    val invalidColour: String = "Use a hex colour, such as #2563eb.",
    val pictureFailed: String = "Couldn’t load the picture",
) {
    /** “Page 2 of 7” in the host's words. */
    fun page(page: Int, count: Int): String =
        pageOf.replace("%1\$d", page.toString()).replace("%2\$d", count.toString())

    /** “99+” in the host's words. */
    fun overflow(limit: Int): String = countOverflow.replace("%d", limit.toString())
}
