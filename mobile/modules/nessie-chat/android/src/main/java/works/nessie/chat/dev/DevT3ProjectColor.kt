package works.nessie.chat

import androidx.compose.ui.graphics.Color
import java.text.Normalizer
import java.util.Locale
import works.nessie.ui.NessieColor

// T3's ProjectIconColor order is part of the project-name hash. Use a readable shade for each theme.
private data class ProjectColor(val name: String, val light: String, val dark: String)

private val projectColors = listOf(
    ProjectColor("gray", "#374151", "#9ca3af"),
    ProjectColor("red", "#991b1b", "#f87171"),
    ProjectColor("orange", "#9a3412", "#fb923c"),
    ProjectColor("amber", "#92400e", "#fbbf24"),
    ProjectColor("yellow", "#854d0e", "#facc15"),
    ProjectColor("lime", "#3f6212", "#a3e635"),
    ProjectColor("green", "#166534", "#4ade80"),
    ProjectColor("emerald", "#065f46", "#34d399"),
    ProjectColor("teal", "#115e59", "#2dd4bf"),
    ProjectColor("cyan", "#155e75", "#22d3ee"),
    ProjectColor("sky", "#075985", "#38bdf8"),
    ProjectColor("blue", "#1e40af", "#60a5fa"),
    ProjectColor("indigo", "#3730a3", "#818cf8"),
    ProjectColor("violet", "#5b21b6", "#a78bfa"),
    ProjectColor("purple", "#6b21a8", "#c084fc"),
    ProjectColor("fuchsia", "#86198f", "#e879f9"),
    ProjectColor("pink", "#9d174d", "#f472b6"),
    ProjectColor("rose", "#9f1239", "#fb7185"),
)

internal fun devT3ProjectInk(name: String, project: String, dark: Boolean): Color? {
    val color = projectColors.firstOrNull { it.name == name } ?: run {
        // Older snapshots can have the initials without a colour. Hash code points, not UTF-16 units.
        val seed = Normalizer.normalize(project, Normalizer.Form.NFKC).trim().lowercase(Locale.US).ifEmpty { "project" }
        val index = seed.codePoints().reduce(0) { value, point -> (value * 31 + point) % projectColors.size }
        projectColors[index]
    }
    return NessieColor.css(if (dark) color.dark else color.light)
}
