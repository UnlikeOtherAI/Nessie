package works.nessie.chat

/**
 * The part of JMESPath a Transform step is written in, so the designer can show what an expression gives before it
 * runs (`jmespath-preview.ts`). The server compiles the same expression again when it is saved.
 */
internal object AutoJMESPath {
    private const val LONGEST = 4 * 1024
    private val PLAIN = Regex("[A-Za-z_][A-Za-z0-9_]*")

    /** What an expression gives, or why it gives nothing. */
    class Answer(val value: AutoValue?, val refusal: String?)

    /** Why an expression cannot be read, or null. */
    fun problem(session: AdminSession, expression: String): String? {
        if (expression.toByteArray().size > LONGEST) {
            return session.adminText("workflows.expressionTooLong", "limit" to LONGEST)
        }
        return try {
            AutoJMESParser(expression).whole()
            null
        } catch (_: AutoJMESRefusal) {
            session.adminText("workflows.invalidExpression")
        }
    }

    /** Null: there is no expression yet. */
    fun preview(session: AdminSession, expression: String, sample: AutoValue): Answer? {
        val trimmed = expression.trim()
        if (trimmed.isEmpty()) return null
        problem(session, trimmed)?.let { return Answer(null, it) }
        return try {
            Answer(AutoJMESRun.value(AutoJMESParser(trimmed).whole(), sample), null)
        } catch (_: AutoJMESRefusal) {
            Answer(null, session.adminText("workflows.invalidExpression"))
        }
    }

    // MARK: The sample a person picks from

    class Branch(val expression: String, val preview: String, val children: List<Branch>)

    class SampleContext(val document: AutoValue, val outputs: Map<String, AutoValue>, val relative: Boolean)

    /** Only step outputs are recorded. Never substitute one for a different input or a computed source. */
    fun samples(outputs: Map<String, AutoValue>, source: AutoValue?): SampleContext? {
        if (source == null || source.raw == "") {
            val steps = outputs.mapValues { autoObject("output" to it.value) }
            return SampleContext(autoObject("steps" to steps), outputs, false)
        }
        val token = (source.raw as? String)?.trim() ?: return null
        if (!token.startsWith("{{") || !token.endsWith("}}")) return null
        val parts = token.drop(2).dropLast(2).trim().split('.')
        if (parts.size < 3 || parts[0] != "steps" || parts[2] != "output") return null
        var value = outputs[parts[1]] ?: return null
        for (key in parts.drop(3)) {
            value = if (value.raw is List<*>) {
                value.items.getOrNull(key.toIntOrNull() ?: return null) ?: return null
            } else value.fields[key] ?: return null
        }
        return SampleContext(value, mapOf(parts[1] to value), true)
    }

    /** What one earlier step gave, as a tree whose every line is the expression for it. */
    fun tree(root: String, sample: AutoValue, relative: Boolean): Branch =
        branch(sample, if (relative) "" else "steps." + quoted(root) + ".output", 0)

    private fun quoted(key: String): String =
        if (PLAIN.matches(key)) key else "\"" + key.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun branch(value: AutoValue, path: String, depth: Int): Branch {
        val children = when {
            depth >= 6 -> emptyList()
            value.raw is List<*> ->
                value.items.take(40).mapIndexed { index, held -> branch(held, "$path[$index]", depth + 1) }
            else -> value.fields.toSortedMap().entries.take(40).map { (key, held) ->
                branch(held, if (path.isEmpty()) quoted(key) else path + "." + quoted(key), depth + 1)
            }
        }
        return Branch(path.ifEmpty { "@" }, preview(value), children)
    }

    private fun preview(value: AutoValue): String = when (val raw = value.raw) {
        null -> "null"
        is String -> "\"" + (if (raw.length > 48) raw.take(48) + "…" else raw) + "\""
        is List<*> -> "[" + raw.size + "]"
        is Map<*, *> -> "{…}"
        else -> value.pretty()
    }
}

internal class AutoJMESRefusal : Exception()

/** An expression as it was read. */
internal sealed interface AutoJMESNode {
    data object Current : AutoJMESNode
    class Literal(val value: AutoValue) : AutoJMESNode
    class Field(val name: String) : AutoJMESNode
    class Index(val at: Int) : AutoJMESNode
    class Then(val left: AutoJMESNode, val right: AutoJMESNode) : AutoJMESNode

    /** `*`, `[*]`, `[]` and `[?…]`: the right side is asked of each value the left side gives. */
    class Each(val left: AutoJMESNode, val spread: AutoJMESSpread, val right: AutoJMESNode) : AutoJMESNode
    class Items(val nodes: List<AutoJMESNode>) : AutoJMESNode
    class Hash(val pairs: List<Pair<String, AutoJMESNode>>) : AutoJMESNode
    class Compare(val sign: String, val left: AutoJMESNode, val right: AutoJMESNode) : AutoJMESNode
    class And(val left: AutoJMESNode, val right: AutoJMESNode) : AutoJMESNode
    class Or(val left: AutoJMESNode, val right: AutoJMESNode) : AutoJMESNode
    class Not(val inner: AutoJMESNode) : AutoJMESNode
    class Call(val name: String, val arguments: List<AutoJMESNode>) : AutoJMESNode
    class Reference(val inner: AutoJMESNode) : AutoJMESNode
}

internal sealed interface AutoJMESSpread {
    data object Values : AutoJMESSpread
    data object All : AutoJMESSpread
    data object Flat : AutoJMESSpread
    class Slice(val start: Int?, val stop: Int?, val step: Int) : AutoJMESSpread
    class Filter(val condition: AutoJMESNode) : AutoJMESSpread
}

/** Splits an expression into its marks, names and values. */
private class AutoJMESReader(private val text: String) {
    sealed interface Token
    data class Name(val text: String, val quoted: Boolean) : Token
    data class Literal(val value: AutoValue) : Token
    data class Number(val value: Int) : Token
    data class Sign(val text: String) : Token
    data object End : Token

    private var index = 0

    private fun letter(mark: Char) = mark in 'a'..'z' || mark in 'A'..'Z' || mark == '_'
    private fun digit(mark: Char) = mark in '0'..'9'

    private fun span(holds: (Char) -> Boolean): String {
        val start = index++
        while (index < text.length && holds(text[index])) index++
        return text.substring(start, index)
    }

    /** What stands between two quotes, with only the quote itself unescaped. */
    private fun quoted(quote: Char): String {
        val out = StringBuilder()
        index++
        while (index < text.length && text[index] != quote) {
            if (text[index] == '\\' && index + 1 < text.length) {
                if (text[index + 1] != quote) out.append('\\')
                out.append(text[index + 1])
                index += 2
            } else {
                out.append(text[index++])
            }
        }
        if (index >= text.length) throw AutoJMESRefusal()
        index++
        return out.toString()
    }

    fun tokens(): List<Token> = buildList {
        while (index < text.length) {
            val mark = text[index]
            if (mark.isWhitespace()) index++ else add(token(mark))
        }
    }

    private fun token(mark: Char): Token {
        if (letter(mark)) return Name(span { letter(it) || digit(it) }, quoted = false)
        if (digit(mark) || mark == '-') return Number(span { digit(it) }.toIntOrNull() ?: throw AutoJMESRefusal())
        if (mark == '\'') return Literal(AutoValue(quoted(mark)))
        if (mark == '`') {
            val raw = quoted(mark).trim()
            return Literal(AutoValue.parse(raw) ?: AutoValue(raw))
        }
        if (mark == '"') {
            // quoted() already decodes escaped quotes. Only remaining JSON escapes need the platform reader.
            val key = quoted(mark)
            if (key.any { it < ' ' }) throw AutoJMESRefusal()
            if ('\\' !in key) return Name(key, quoted = true)
            val name = AutoValue.parse("\"" + key.replace("\"", "\\\"") + "\"")?.raw as? String
            return Name(name ?: throw AutoJMESRefusal(), quoted = true)
        }
        val two = text.substring(index, minOf(index + 2, text.length))
        val sign = if (two in DOUBLE) two else mark.toString().takeIf { mark in ".*[]{}(),:|<>!@&" }
        index += sign?.length ?: throw AutoJMESRefusal()
        return Sign(sign)
    }

    private companion object {
        val DOUBLE = listOf("||", "&&", "==", "!=", "<=", ">=", "[?", "[]")
    }
}

/** Reads an expression, strongest binding first. */
internal class AutoJMESParser(text: String) {
    private val tokens = AutoJMESReader(text).tokens()
    private var at = 0

    private val next: AutoJMESReader.Token get() = tokens.getOrNull(at) ?: AutoJMESReader.End
    private val sign: String? get() = (next as? AutoJMESReader.Sign)?.text

    private fun take(wanted: String): Boolean {
        if (sign != wanted) return false
        at++
        return true
    }

    private fun need(wanted: String) {
        if (!take(wanted)) throw AutoJMESRefusal()
    }

    fun whole(): AutoJMESNode {
        val node = expression(0)
        if (next != AutoJMESReader.End) throw AutoJMESRefusal()
        return node
    }

    private fun power(): Int = when (sign) {
        "|" -> 1
        "||" -> 2
        "&&" -> 3
        "==", "!=", "<", "<=", ">", ">=" -> 5
        "[]" -> 9
        "*" -> 20
        "[?" -> 21
        "." -> 40
        "{" -> 50
        "[" -> 55
        else -> 0
    }

    private fun expression(strength: Int): AutoJMESNode = tails(head(), strength)

    private fun tails(start: AutoJMESNode, strength: Int): AutoJMESNode {
        var left = start
        while (power() > strength) left = tail(left)
        return left
    }

    private fun head(): AutoJMESNode {
        val token = next
        at++
        return when (token) {
            is AutoJMESReader.Literal -> AutoJMESNode.Literal(token.value)
            is AutoJMESReader.Name ->
                if (!token.quoted && take("(")) call(token.text) else AutoJMESNode.Field(token.text)
            is AutoJMESReader.Sign -> when (token.text) {
                "@" -> AutoJMESNode.Current
                "!" -> AutoJMESNode.Not(expression(45))
                "&" -> AutoJMESNode.Reference(expression(0))
                "*" -> AutoJMESNode.Each(AutoJMESNode.Current, AutoJMESSpread.Values, projected(20))
                "[]" -> AutoJMESNode.Each(AutoJMESNode.Current, AutoJMESSpread.Flat, projected(9))
                "[?" -> filter(AutoJMESNode.Current)
                "{" -> hash()
                "[" -> bracket(AutoJMESNode.Current, first = true)
                "(" -> expression(0).also { need(")") }
                else -> throw AutoJMESRefusal()
            }
            else -> throw AutoJMESRefusal()
        }
    }

    private fun tail(left: AutoJMESNode): AutoJMESNode {
        val mark = sign ?: throw AutoJMESRefusal()
        at++
        return when (mark) {
            "|" -> AutoJMESNode.Then(left, expression(1))
            "||" -> AutoJMESNode.Or(left, expression(2))
            "&&" -> AutoJMESNode.And(left, expression(3))
            "==", "!=", "<", "<=", ">", ">=" -> AutoJMESNode.Compare(mark, left, expression(5))
            "[]" -> AutoJMESNode.Each(left, AutoJMESSpread.Flat, projected(9))
            "[?" -> filter(left)
            "[" -> bracket(left, first = false)
            "." -> if (take("*")) AutoJMESNode.Each(left, AutoJMESSpread.Values, projected(20))
                else AutoJMESNode.Then(left, after(40))
            else -> throw AutoJMESRefusal()
        }
    }

    /** What may follow a dot: a name, a function, `[a, b]` or `{a: b}`. */
    private fun after(strength: Int): AutoJMESNode = when {
        next is AutoJMESReader.Name || sign == "*" -> expression(strength)
        take("[") -> list()
        take("{") -> hash()
        else -> throw AutoJMESRefusal()
    }

    private fun projected(strength: Int): AutoJMESNode {
        if (power() < 10) return AutoJMESNode.Current
        if (take("[?")) return tails(filter(AutoJMESNode.Current), strength)
        if (take("[")) return tails(bracket(AutoJMESNode.Current, first = true), strength)
        need(".")
        return after(strength)
    }

    private fun filter(left: AutoJMESNode): AutoJMESNode {
        val condition = expression(0)
        need("]")
        val right = if (sign == "[]") AutoJMESNode.Current else projected(21)
        return AutoJMESNode.Each(left, AutoJMESSpread.Filter(condition), right)
    }

    private fun bracket(left: AutoJMESNode, first: Boolean): AutoJMESNode {
        if (take("*")) {
            if (take("]")) return AutoJMESNode.Each(left, AutoJMESSpread.All, projected(20))
            if (!first) throw AutoJMESRefusal()
            at--
            return list()
        }
        if (next !is AutoJMESReader.Number && sign != ":") {
            if (!first) throw AutoJMESRefusal()
            return list()
        }
        val parts = mutableListOf<Int?>(null)
        while (!take("]")) {
            val token = next
            if (take(":")) {
                parts += null
            } else if (token is AutoJMESReader.Number && parts.last() == null) {
                at++
                parts[parts.lastIndex] = token.value
            } else {
                throw AutoJMESRefusal()
            }
        }
        val only = parts.singleOrNull()
        if (only != null) return AutoJMESNode.Then(left, AutoJMESNode.Index(only))
        val step = parts.getOrNull(2) ?: 1
        if (parts.size !in 2..3 || step == 0) throw AutoJMESRefusal()
        return AutoJMESNode.Each(left, AutoJMESSpread.Slice(parts[0], parts[1], step), projected(20))
    }

    private fun list(): AutoJMESNode {
        val nodes = mutableListOf(expression(0))
        while (take(",")) nodes += expression(0)
        need("]")
        return AutoJMESNode.Items(nodes)
    }

    private fun hash(): AutoJMESNode {
        val pairs = mutableListOf<Pair<String, AutoJMESNode>>()
        do {
            val name = (next as? AutoJMESReader.Name)?.text ?: throw AutoJMESRefusal()
            at++
            need(":")
            pairs += name to expression(0)
        } while (take(","))
        need("}")
        return AutoJMESNode.Hash(pairs)
    }

    private fun call(name: String): AutoJMESNode {
        val arguments = mutableListOf<AutoJMESNode>()
        if (take(")")) return AutoJMESNode.Call(name, arguments)
        do {
            arguments += expression(0)
        } while (take(","))
        need(")")
        return AutoJMESNode.Call(name, arguments)
    }
}
