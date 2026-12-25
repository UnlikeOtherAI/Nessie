package works.nessie.ui

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.StringReader
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler

/** One element of the file, with its words where they stand. */
internal class VectorElement(val name: String, val attributes: Map<String, String>) {
    sealed interface Child {
        class Element(val element: VectorElement) : Child
        class Words(val words: String) : Child
    }

    val children = mutableListOf<Child>()
    val elements: List<VectorElement> get() = children.mapNotNull { (it as? Child.Element)?.element }
    val words: String
        get() = children.joinToString("") { child ->
            when (child) {
                is Child.Element -> child.element.words
                is Child.Words -> child.words
            }
        }
    val link: String? get() = attributes["href"] ?: attributes["xlink:href"]

    fun number(key: String, fallback: Float = 0f): Float =
        attributes[key]?.let { VectorLength.read(it) } ?: fallback
}

/** The file as elements. Nothing it names is opened: no entity, no style sheet, no other file. */
internal class VectorTree private constructor() : DefaultHandler() {
    var root: VectorElement? = null
        private set
    val named = mutableMapOf<String, VectorElement>()
    val sheets = mutableListOf<String>()
    private val open = ArrayDeque<VectorElement>()
    private var count = 0
    private var failed = false

    override fun resolveEntity(publicId: String?, systemId: String?): InputSource = InputSource(StringReader(""))

    override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes) {
        if (++count > ELEMENT_LIMIT || open.size >= DEPTH_LIMIT) {
            failed = true
            throw SAXException("The drawing is too large")
        }
        val said = buildMap {
            for (index in 0 until attributes.length) {
                put(attributes.getQName(index).ifEmpty { attributes.getLocalName(index) }, attributes.getValue(index))
            }
        }
        val name = qName.orEmpty().ifEmpty { localName.orEmpty() }.removePrefix("svg:")
        val element = VectorElement(name, said)
        val above = open.lastOrNull()
        if (above != null) above.children += VectorElement.Child.Element(element) else if (root == null) root = element
        said["id"]?.let { named.putIfAbsent(it, element) }
        open.addLast(element)
    }

    override fun endElement(uri: String?, localName: String?, qName: String?) {
        val element = open.removeLastOrNull() ?: return
        if (element.name == "style") sheets += element.words
    }

    override fun characters(letters: CharArray, start: Int, length: Int) {
        open.lastOrNull()?.children?.add(VectorElement.Child.Words(String(letters, start, length)))
    }

    companion object {
        private const val ELEMENT_LIMIT = 20_000
        private const val DEPTH_LIMIT = 64

        fun read(bytes: ByteArray): VectorTree? {
            // Two bytes to a letter would hide an entity from this look.
            if (0.toByte() in bytes || "<!ENTITY" in String(bytes, Charsets.ISO_8859_1).uppercase()) return null
            val tree = VectorTree()
            try {
                SAXParserFactory.newInstance().newSAXParser().parse(ByteArrayInputStream(bytes), tree)
            } catch (_: SAXException) {
                // A file cut short still shows what it has, as a browser does, once its page is known.
            } catch (_: IOException) {
                // So does one with letters its encoding does not have.
            }
            return tree.takeIf { !it.failed && it.root?.name == "svg" }
        }
    }
}

/** A length in the drawing's own units. A percentage needs what it is a part of. */
internal object VectorLength {
    private val units = listOf(
        "px" to 1f, "pt" to 4 / 3f, "pc" to 16f, "mm" to 96 / 25.4f, "cm" to 96 / 2.54f, "in" to 96f, "rem" to 16f,
    )

    fun read(words: String, whole: Float = 1f, font: Float = 16f): Float? {
        val text = words.trim().lowercase()
        val unit = units.firstOrNull { text.endsWith(it.first) }
        val (digits, scale) = when {
            text.endsWith("%") -> text.dropLast(1) to whole / 100
            unit != null -> text.removeSuffix(unit.first) to unit.second
            text.endsWith("em") -> text.dropLast(2) to font
            text.endsWith("ex") -> text.dropLast(2) to font / 2
            else -> text to 1f
        }
        return digits.trim().toFloatOrNull()?.takeIf { it.isFinite() }?.times(scale)
    }

    fun list(words: String): List<Float> =
        words.split(',', ' ', '\n', '\t', '\r').filter { it.isNotEmpty() }.mapNotNull { read(it) }
}
