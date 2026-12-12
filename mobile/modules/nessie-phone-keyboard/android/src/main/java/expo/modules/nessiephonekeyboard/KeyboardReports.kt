package expo.modules.nessiephonekeyboard

/** USB HID usage-page 7, US ANSI layout. Never transliterate or emit control text. */
object KeyboardReports {
    val descriptor = intArrayOf(
        0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, // Generic Desktop / Keyboard
        0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0x15, 0, 0x25, 1,
        0x75, 1, 0x95, 8, 0x81, 2, // modifier bitmap
        0x95, 1, 0x75, 8, 0x81, 1, // reserved
        0x95, 5, 0x75, 1, 0x05, 8, 0x19, 1, 0x29, 5, 0x91, 2, // LEDs
        0x95, 1, 0x75, 3, 0x91, 1,
        0x95, 6, 0x75, 8, 0x15, 0, 0x25, 0x65, 0x05, 7,
        0x19, 0, 0x29, 0x65, 0x81, 0, 0xc0
    ).map { it.toByte() }.toByteArray()
    fun released() = ByteArray(8)
    fun key(usage: Int, modifier: Int = 0) = byteArrayOf(modifier.toByte(), 0, usage.toByte(), 0, 0, 0, 0, 0)
    fun text(text: String): List<ByteArray> {
        require(text.isNotEmpty() && text.length <= 2000) { "length" }
        // Validate the entire string before sending even the first report.
        require(text.all { it in ' '..'~' }) { "unsupported_text" }
        return text.map { char ->
            when (char) {
                in 'a'..'z' -> key(4 + char.code - 'a'.code)
                in 'A'..'Z' -> key(4 + char.code - 'A'.code, 2)
                in '1'..'9' -> key(30 + char.code - '1'.code)
                '0' -> key(39)
                ' ' -> key(44)
                else -> {
                    val plain = "-=[]\\;'`,./"
                    val shifted = "_+{}|:\"~<>?"
                    val usages = intArrayOf(45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56)
                    val digitShift = "!@#$%^&*()"
                    when {
                        char in plain -> key(usages[plain.indexOf(char)])
                        char in shifted -> key(usages[shifted.indexOf(char)], 2)
                        else -> key(30 + digitShift.indexOf(char), 2)
                    }
                }
            }
        }
    }
    fun control(name: String): List<ByteArray> = listOf(key(when (name) {
        "enter" -> 40; "backspace" -> 42; "tab" -> 43; "escape" -> 41
        "left" -> 80; "right" -> 79; "up" -> 82; "down" -> 81
        else -> error("unsupported_key")
    }))
}
