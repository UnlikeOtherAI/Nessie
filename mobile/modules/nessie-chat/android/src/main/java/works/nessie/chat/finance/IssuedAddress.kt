package works.nessie.chat

import android.net.Uri
import java.time.Instant
import java.time.LocalDate
import org.json.JSONObject

internal val documentSizes = listOf(10, 25, 50, 100)
internal val boundaryKeys = listOf("throughSequence", "knownThrough", "effectiveThrough")

internal fun validDocumentBound(key: String, value: String): Boolean {
    if (key == "throughSequence") return value.matches(Regex("0|[1-9][0-9]{0,18}")) && value.toLongOrNull() != null
    return value.matches(Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z""")) &&
        runCatching { LocalDate.parse(value.take(10)); Instant.parse(value) }.isSuccess
}

internal fun PageSession.clientFilter(text: String): CustomerLink {
    val raw = JSONObject(text)
    require(raw.length() == 6 && raw.text("teamId") == route.team && raw.text("organizationId") == route.organization &&
        raw.text("provider") == "deepcrm" && financeId(raw.text("authorityBindingId")) &&
        listOf(raw.text("nativeObjectId"), raw.text("nativeRecordId")).all {
            it.length in 1..200 && it !in setOf(".", "..") && it.none { character -> character.isISOControl() }
        })
    return CustomerLink(raw.keys().asSequence().associateWith { raw.text(it) })
}

internal class IssuedAddress(session: PageSession) {
    private val uri: Uri = session.uri
    val kind = if (uri.pathSegments[2] == "credits") "credit" else "invoice"
    val root = "/finance/live/${kind}s"
    val id = uri.pathSegments.getOrNull(3)?.lowercase()
    val paging = DocumentCursor(uri)
    val client = uri.getQueryParameter("client")?.let(session::clientFilter)
    val bounds = boundaryKeys.mapNotNull { key -> uri.getQueryParameter(key)?.let { key to it } }.toMap()
    val size = uri.getQueryParameter("limit")?.toInt()
    val live get() = bounds.isEmpty()
    init {
        require((size == null || size in documentSizes) && (id == null || (financeId(id) && client == null)) &&
            bounds.all { (key, value) -> validDocumentBound(key, value) })
    }
}
