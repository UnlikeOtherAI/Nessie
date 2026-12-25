package works.nessie.chat

import java.io.DataInputStream
import java.io.File
import java.io.StringReader
import java.util.zip.ZipFile
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.helpers.DefaultHandler

/** Read only known OOXML parts in memory. Never unpack to disk, resolve an
 * external relationship, or interpret a formula, macro or embedded object. */
internal class OfficePackage(private val zip: ZipFile) {
    private var xmlLeft = 4_000_000
    private var mediaLeft = 3_000_000
    private var elementsLeft = 70_000
    private var attributesLeft = 160_000
    private val paths: Set<String>
    private val parser = SAXParserFactory.newInstance().apply { isNamespaceAware = true }.newSAXParser()

    init {
        require(zip.size() in 1..4096)
        paths = zip.entries().asSequence().map { it.name }.toSet()
        require(paths.size == zip.size())
    }

    fun numbered(prefix: String): List<String> = paths.mapNotNull { path ->
        if (!path.startsWith(prefix) || !path.endsWith(".xml")) null
        else path.removePrefix(prefix).removeSuffix(".xml").toIntOrNull()?.let { it to path }
    }.sortedBy { it.first }.map { it.second }.also { require(it.size in 1..128) }

    fun ordered(manifest: OfficeNode?, index: String, path: String, prefix: String): List<Pair<String, String?>> {
        val parts = numbered(prefix)
        val bindings = assets(path)
        val ordered = manifest?.child(index)?.children.orEmpty().mapNotNull { item ->
            val part = bindings[item["id"]]?.takeIf { it in parts } ?: return@mapNotNull null
            part to item["name"]
        }
        if (ordered.isEmpty()) return parts.map { it to null }
        require(ordered.size <= 128)
        return ordered
    }

    private fun bytes(path: String, limit: Int): ByteArray {
        val entry = requireNotNull(zip.getEntry(path))
        require(entry.size in 1..limit.toLong())
        return ByteArray(entry.size.toInt()).also { buffer ->
            DataInputStream(zip.getInputStream(entry)).use {
                it.readFully(buffer)
                check(it.read() == -1)
            }
        }
    }

    fun media(path: String): ByteArray? {
        if ((zip.getEntry(path)?.size ?: 0L) !in 1L..mediaLeft.toLong()) return null
        return bytes(path, mediaLeft).also { mediaLeft -= it.size }
    }

    fun xml(path: String): OfficeNode? {
        if (path !in paths) return null
        val source = bytes(path, xmlLeft).also { xmlLeft -= it.size }
            .decodeToString(throwOnInvalidSequence = true).removePrefix("\uFEFF")
        // Supply decoded characters, so an in-band encoding cannot bypass this check.
        require("<!DOCTYPE" !in source && '\u0000' !in source)
        val stack = mutableListOf(OfficeNode("", emptyMap()))
        parser.parse(InputSource(StringReader(source)), object : DefaultHandler() {
            override fun resolveEntity(publicId: String?, systemId: String?): InputSource =
                error("External entities are disabled")

            override fun startElement(uri: String, name: String, qualified: String, attrs: Attributes) {
                attributesLeft -= attrs.length
                require(--elementsLeft >= 0 && attributesLeft >= 0 && stack.size < 96)
                val attributes = (0 until attrs.length).associate { attrs.getLocalName(it) to attrs.getValue(it) }
                val element = OfficeNode(name, attributes)
                stack.last().children.add(element)
                stack.add(element)
            }

            override fun characters(buffer: CharArray, start: Int, count: Int) {
                val element = stack.last()
                if (element.name == "t" || element.name == "v") element.content.append(buffer, start, count)
            }

            override fun endElement(uri: String, name: String, qualified: String) {
                stack.removeAt(stack.lastIndex)
            }
        })
        return stack.single().children.single()
    }

    /** Relationship IDs are scoped to the owning part and targets stay in the same package family. */
    fun assets(part: String): Map<String, String> {
        val parent = part.substringBeforeLast('/')
        val rels = parent + "/_rels/" + part.substringAfterLast('/') + ".rels"
        val family = parent.substringBefore('/')
        return xml(rels)?.children.orEmpty().mapNotNull { rel ->
            if (rel.name != "Relationship" || rel["TargetMode"] == "External") return@mapNotNull null
            val target = rel["Target"] ?: return@mapNotNull null
            val relative = when {
                target.startsWith("/$family/") -> target.removePrefix("/$family/")
                parent == family -> target
                target.startsWith("../") -> target.removePrefix("../")
                else -> return@mapNotNull null
            }
            val path = "$family/$relative"
            if (path !in paths || !allowedTarget(family, relative, rel["Type"])) return@mapNotNull null
            (rel["Id"] ?: return@mapNotNull null) to path
        }.toMap()
    }

    private fun allowedTarget(family: String, path: String, type: String?): Boolean {
        if (assetPath.matches(path)) return true
        if (family != "ppt" || type == null) return false
        val prefix = type.substringBeforeLast('/')
        if (prefix != "http://schemas.openxmlformats.org/officeDocument/2006/relationships" &&
            prefix != "http://purl.oclc.org/ooxml/officeDocument/relationships") return false
        return when (type.substringAfterLast('/')) {
            "slideLayout" -> layoutPath.matches(path)
            "slideMaster" -> masterPath.matches(path)
            "theme" -> themePath.matches(path)
            else -> false
        }
    }

    private companion object {
        val assetPath = Regex(
            """(?:media/[A-Za-z0-9_. -]+|(?:header|footer|charts/chart|drawings/drawing|slides/slide|worksheets/sheet)[0-9]+\.xml)""",
        )
        val layoutPath = Regex("""slideLayouts/slideLayout[0-9]+\.xml""")
        val themePath = Regex("""theme/theme[0-9]+\.xml""")
        val masterPath = Regex("""slideMasters/slideMaster[0-9]+\.xml""")
    }
}

internal class OfficeNode(val name: String, private val attributes: Map<String, String>) {
    val children = mutableListOf<OfficeNode>()
    val content = StringBuilder()
    operator fun get(key: String): String? = attributes[key]
    fun child(name: String) = children.firstOrNull { it.name == name }
    fun nested(name: String): Sequence<OfficeNode> = sequence {
        for (child in children) {
            if (child.name == name) yield(child) else yieldAll(child.nested(name))
        }
    }
    fun text() = nested("t").joinToString("") { it.content }
}

internal fun officePreview(file: File, kind: PreviewKind, image: (ByteArray) -> OfficeImage?): OfficePreview =
    ZipFile(file).use { OfficeRenderer(OfficePackage(it), image).render(kind) }
