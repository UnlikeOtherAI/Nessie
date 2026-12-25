package works.nessie.chat

import org.json.JSONObject
import java.math.BigDecimal
import java.net.URI
import java.net.URISyntaxException
import java.text.Collator

// What the web's renderers work out from a dataset, done the same way here.

internal class DashboardCategory(val name: String, val values: MutableMap<String, Double> = mutableMapOf())

internal fun JSONObject.dashboardNumber(name: String): Double? = (opt(name) as? Number)?.toDouble()

/** A cell as words, without any number formatting; null for an empty cell. */
internal fun dashboardPlain(value: Any?): String? = when (value) {
    is String -> value
    is Boolean -> value.toString()
    is Number -> BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
    else -> null
}

/** One value per declared category, sorted and cut as the binding says. */
internal fun dashboardCategories(
    dataset: DashboardDataset, binding: DashboardCategoryBinding,
): List<DashboardCategory> {
    val grouped = linkedMapOf<String, DashboardCategory>()
    for (row in dataset.rows) {
        val name = dashboardPlain(row.opt(binding.category)) ?: "—"
        val bucket = grouped.getOrPut(name) { DashboardCategory(name) }
        for (series in binding.series) {
            val number = row.dashboardNumber(series.key) ?: continue
            bucket.values[series.key] = (bucket.values[series.key] ?: 0.0) + number
        }
    }
    val rows = grouped.values.toList()
    val primary = binding.series.firstOrNull()?.key
    if (binding.sort == "source" || primary == null) return rows
    if (binding.sort == "category") {
        val collator = Collator.getInstance()
        return rows.sortedWith { left, right -> collator.compare(left.name, right.name) }
    }
    return if (binding.sort == "value_asc") rows.sortedBy { it.values[primary] ?: 0.0 }
    else rows.sortedByDescending { it.values[primary] ?: 0.0 }
}

internal fun dashboardSorted(rows: List<JSONObject>, key: String?, ascending: Boolean): List<JSONObject> {
    if (key == null) return rows
    val collator = Collator.getInstance()
    val order = Comparator<JSONObject> { left, right ->
        val first = left.dashboardNumber(key)
        val second = right.dashboardNumber(key)
        if (first != null && second != null) first.compareTo(second)
        else collator.compare(dashboardPlain(left.opt(key)).orEmpty(), dashboardPlain(right.opt(key)).orEmpty())
    }
    return rows.sortedWith(if (ascending) order else order.reversed())
}

/** Only explicitly bound, credential-free web destinations become links. */
internal fun dashboardLink(value: Any?): String? {
    val text = value as? String ?: return null
    return try {
        val uri = URI(text)
        val web = uri.scheme == "https" || uri.scheme == "http"
        if (web && uri.userInfo == null && !uri.host.isNullOrEmpty()) uri.toString() else null
    } catch (error: URISyntaxException) {
        // Not an address: the cell stays plain text.
        null
    }
}
