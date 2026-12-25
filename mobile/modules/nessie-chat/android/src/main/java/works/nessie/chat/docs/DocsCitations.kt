package works.nessie.chat

import org.json.JSONObject
import java.net.URI

/**
 * A DeepWater report's citations open their source from the passage (`lib/research-report.ts`). Reading only:
 * the stored document and what the editor writes are never touched.
 */
internal object DocsCitations {
    private val referenceLine = Regex("""^\s*\[\d+]\s+.*\s[—–-]\s+\S""")
    private val entry = Regex("""(?:^\s*|\s)\[(\d+)]\s+""")
    private val separator = Regex("""\s[—–-]\s+""")
    private val citation = Regex("""\[#?\d+(?:\s*[,;]\s*#?\d+)*]""")
    private val digits = Regex("""\d+""")
    private val space = Regex("""\s""")

    /** Provenance, never inferred from a title, label or the document's prose. */
    fun isReport(metadata: JSONObject) = listOf("deepWaterReport", "deepWaterSummary").any { key ->
        val marker = metadata.obj(key)
        marker.text("runId").isNotBlank() && marker.text("reportFileId").isNotBlank()
    }

    fun linked(blocks: List<DocsBlock>, metadata: JSONObject): List<DocsBlock> {
        if (!isReport(metadata)) return blocks
        val sources = mutableMapOf<Int, String>()
        collect(blocks, sources)
        if (sources.isEmpty()) return blocks
        return blocks.map { link(it, sources) }
    }

    /** Untrusted report links may open web pages, never app routes, credentials or other schemes. */
    private fun webUrl(raw: String): String? {
        val url = runCatching { URI(raw) }.getOrNull() ?: return null
        val web = url.scheme?.lowercase() in setOf("http", "https")
        return raw.takeIf { web && !url.host.isNullOrEmpty() && url.rawUserInfo == null }
    }

    private fun lines(items: List<DocsInline>): List<List<DocsInline>> {
        val lines = mutableListOf(mutableListOf<DocsInline>())
        items.forEach { if (it is DocsInline.LineBreak) lines.add(mutableListOf()) else lines.last().add(it) }
        return lines
    }

    private fun isReferenceLine(items: List<DocsInline>): Boolean {
        val words = items.joinToString("") { it.words }
        return referenceLine.containsMatchIn(words) && ("://" in words || items.any { it is DocsInline.Link })
    }

    /** `[n] Title — URL`, one or several to a line. The number is DeepWater's own, never the entry's position. */
    private fun read(items: List<DocsInline>, sources: MutableMap<Int, String>) {
        if (!isReferenceLine(items)) return
        val words = StringBuilder()
        val links = mutableMapOf<Int, String>()
        items.forEach {
            if (it is DocsInline.Link) links[words.length] = it.href
            words.append(it.words)
        }
        val entries = entry.findAll(words).toList()
        entries.forEachIndexed { index, match ->
            val number = match.groupValues[1].toIntOrNull() ?: return@forEachIndexed
            if (number <= 0 || number in sources) return@forEachIndexed
            val end = entries.getOrNull(index + 1)?.range?.first ?: words.length
            val from = match.range.last + 1
            if (from >= end) return@forEachIndexed
            separator.findAll(words.substring(from, end)).firstNotNullOfOrNull { found ->
                val start = from + found.range.last + 1
                webUrl(links[start] ?: words.substring(start).split(space, 2).first())
            }?.let { sources[number] = it }
        }
    }

    private fun collect(blocks: List<DocsBlock>, sources: MutableMap<Int, String>) {
        blocks.forEach { block ->
            when (block) {
                is DocsBlock.Paragraph -> lines(block.items).forEach { read(it, sources) }
                is DocsBlock.Heading -> lines(block.items).forEach { read(it, sources) }
                is DocsBlock.Quote -> collect(block.blocks, sources)
                is DocsBlock.ListBlock -> block.items.forEach { collect(it.blocks, sources) }
                else -> Unit
            }
        }
    }

    private fun link(block: DocsBlock, sources: Map<Int, String>): DocsBlock = when (block) {
        is DocsBlock.Paragraph -> block.copy(items = link(block.items, sources))
        is DocsBlock.Heading -> block.copy(items = link(block.items, sources))
        is DocsBlock.Quote -> block.copy(blocks = block.blocks.map { link(it, sources) })
        is DocsBlock.ListBlock -> block.copy(items = block.items.map { item ->
            item.copy(blocks = item.blocks.map { link(it, sources) })
        })
        is DocsBlock.Table -> block.copy(rows = block.rows.map { row ->
            row.map { cell -> cell.copy(blocks = cell.blocks.map { link(it, sources) }) }
        })
        else -> block
    }

    private fun link(items: List<DocsInline>, sources: Map<Int, String>): List<DocsInline> {
        if (lines(items).any(::isReferenceLine)) return items
        return items.flatMap { item ->
            if (item is DocsInline.Text && DocsMark.Code !in item.marks) cited(item, sources) else listOf(item)
        }
    }

    /** `[1]` and `[#2, 3]`: each number with a source opens it. */
    private fun cited(item: DocsInline.Text, sources: Map<Int, String>): List<DocsInline> {
        val value = item.words
        val result = mutableListOf<DocsInline>()
        var done = 0
        citation.findAll(value).forEach { group ->
            val numbers = digits.findAll(group.value).toList()
            numbers.forEach { number ->
                val url = number.value.toIntOrNull()?.let { sources[it] } ?: return@forEach
                val start = group.range.first + if (numbers.size == 1) 0 else number.range.first
                val end = if (numbers.size == 1) group.range.last + 1 else group.range.first + number.range.last + 1
                if (start > done) result.add(DocsInline.Text(value.substring(done, start), item.marks))
                result.add(DocsInline.Link(value.substring(start, end), item.marks, url))
                done = end
            }
        }
        if (done < value.length) result.add(DocsInline.Text(value.substring(done), item.marks))
        return result
    }
}
