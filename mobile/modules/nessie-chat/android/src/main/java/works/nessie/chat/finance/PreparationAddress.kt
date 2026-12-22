package works.nessie.chat

import android.net.Uri

internal class DocumentCursor(uri: Uri) {
    val cursor = uri.getQueryParameter("cursor")
    val stack = uri.getQueryParameters("trail") + listOfNotNull(cursor)
    init {
        val page = uri.getQueryParameter("page") ?: "0"
        require(stack.size <= 10000 && page == stack.size.toString() && (stack.isEmpty() || cursor != null) &&
            stack.all(::valid))
    }

    fun address(base: String, next: String?): String {
        val updated = if (next == null) stack.dropLast(1) else stack + next
        if (updated.isEmpty()) return base
        val result = Uri.parse(base).buildUpon().appendQueryParameter("page", updated.size.toString())
            .appendQueryParameter("cursor", updated.last())
        for (value in updated.dropLast(1)) result.appendQueryParameter("trail", value)
        return result.build().toString()
    }

    companion object {
        fun valid(token: String) = token.matches(Regex("[a-zA-Z0-9_-]{1,4096}"))
    }
}

internal class PreparationAddress(uri: Uri) {
    val kind = if (uri.pathSegments[2] == "credits") "credit" else "invoice"
    val id = uri.pathSegments.getOrNull(4)?.lowercase()
    val root = "/finance/live/${kind}s/preparations"
    val tab = uri.path == "/finance/live/invoices" && uri.getQueryParameter("tab") == "prepared"
    val inventory = if (tab) "/finance/live/invoices?tab=prepared" else root
    val paging = DocumentCursor(uri)
    val field = if (kind == "invoice") "draftId" else "originalInvoiceId"
    val origin = uri.getQueryParameter(field)
    init {
        require(id == null || financeId(id))
        require(origin == null || (financeId(origin) && id == null))
    }
}
