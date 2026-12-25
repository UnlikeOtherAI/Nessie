package org.json

class JSONTokener(private val src: String) {
    private var pos = 0

    fun nextValue(): Any {
        skipWs()
        if (pos >= src.length) throw JSONException("End of input")
        return when (src[pos]) {
            '{' -> readObject()
            '[' -> readArray()
            '"' -> readString()
            't', 'f' -> readBoolean()
            'n' -> readNull()
            else -> readNumber()
        }
    }

    private fun skipWs() {
        while (pos < src.length && src[pos] in " \t\r\n") pos++
    }

    private fun readObject(): JSONObject {
        pos++ // '{'
        val obj = JSONObject()
        skipWs()
        if (pos < src.length && src[pos] == '}') {
            pos++
            return obj
        }
        while (true) {
            skipWs()
            if (pos >= src.length || src[pos] != '"') throw JSONException("Expected key at $pos")
            val key = readString()
            skipWs()
            if (pos >= src.length || src[pos] != ':') throw JSONException("Expected ':' at $pos")
            pos++
            val value = nextValue()
            obj.put(key, value)
            skipWs()
            if (pos >= src.length) throw JSONException("Unterminated object")
            when (src[pos++]) {
                '}' -> return obj
                ',' -> continue
                else -> throw JSONException("Expected ',' or '}' at ${pos - 1}")
            }
        }
    }

    private fun readArray(): JSONArray {
        pos++ // '['
        val arr = JSONArray()
        skipWs()
        if (pos < src.length && src[pos] == ']') {
            pos++
            return arr
        }
        while (true) {
            arr.put(nextValue())
            skipWs()
            if (pos >= src.length) throw JSONException("Unterminated array")
            when (src[pos++]) {
                ']' -> return arr
                ',' -> continue
                else -> throw JSONException("Expected ',' or ']' at ${pos - 1}")
            }
        }
    }

    private fun readString(): String {
        pos++ // '"'
        val sb = StringBuilder()
        while (pos < src.length) {
            val ch = src[pos++]
            if (ch == '"') return sb.toString()
            if (ch != '\\') {
                sb.append(ch)
                continue
            }
            if (pos >= src.length) throw JSONException("Unterminated escape")
            when (val esc = src[pos++]) {
                '"' -> sb.append('"')
                '\\' -> sb.append('\\')
                '/' -> sb.append('/')
                'b' -> sb.append('\b')
                'f' -> sb.append('\u000C')
                'n' -> sb.append('\n')
                'r' -> sb.append('\r')
                't' -> sb.append('\t')
                'u' -> {
                    val hex = src.substring(pos, pos + 4)
                    pos += 4
                    sb.append(hex.toInt(16).toChar())
                }
                else -> throw JSONException("Invalid escape \\$esc")
            }
        }
        throw JSONException("Unterminated string")
    }

    private fun readBoolean(): Boolean {
        if (src.startsWith("true", pos)) {
            pos += 4
            return true
        }
        if (src.startsWith("false", pos)) {
            pos += 5
            return false
        }
        throw JSONException("Invalid boolean at $pos")
    }

    private fun readNull(): Any {
        if (src.startsWith("null", pos)) {
            pos += 4
            return JSONObject.NULL
        }
        throw JSONException("Invalid null at $pos")
    }

    private fun readNumber(): Number {
        val start = pos
        while (pos < src.length && src[pos] in "-+0123456789.eE") pos++
        val token = src.substring(start, pos)
        if (token.isEmpty()) throw JSONException("Invalid number at $start")
        val isFloat = token.contains('.') || token.contains('e', ignoreCase = true)
        if (!isFloat) {
            token.toIntOrNull()?.let { return it }
            token.toLongOrNull()?.let { return it }
        }
        return token.toDoubleOrNull() ?: throw JSONException("Invalid number '$token'")
    }
}
