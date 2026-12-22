package works.nessie.chat

internal class GuideTopic(val title: String, val summary: String, val groups: List<Int>)
internal class GuideGroup(val title: String, val facts: List<Pair<String, String>>)

internal class GuideMatch(path: String, val page: String, private val filters: Map<String, String> = emptyMap()) {
    private val parts = path.trimStart('/').split('/')
    fun matches(segments: List<String>, query: (String) -> String?): Boolean {
        if (parts.size != segments.size || parts.indices.any { parts[it] != "*" && parts[it] != segments[it] }) return false
        return filters.all { (key, value) -> if (value == "+") query(key) != null else query(key) == value }
    }
}

internal fun PageSession.financeGuide(): GuideTopic {
    val route = financeGuideRoutes.firstOrNull { it.matches(uri.pathSegments, uri::getQueryParameter) }
    return financeGuideTopics.getValue(route?.page ?: "unknown")
}
