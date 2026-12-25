package works.nessie.chat

import java.io.File

/** Runs the shared ANSI fixtures against the production DevTerminal parser, fed the same
 *  fixtures.flat the run script generates from fixtures.json, so one set of cases serves
 *  both platforms. Compiled by run.mjs with kotlinc when a machine offers it. */
fun main(arguments: Array<String>) {
    val path = arguments.firstOrNull() ?: "fixtures.flat"
    val lines = File(path).readLines()
    var failures = 0
    var count = 0
    var index = 0
    fun hexBytes(text: String): ByteArray =
        text.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    fun hexText(text: String): String = String(hexBytes(text), Charsets.UTF_8)
    fun color(name: String): DevTerminalColor? =
        if (name == "-") null else DevTerminalColor.values().firstOrNull { it.name.replaceFirstChar { c ->
            c.lowercaseChar() } == name.replaceFirstChar { c -> c.lowercaseChar() } }
    while (index < lines.size) {
        val case = lines[index++]
        if (!case.startsWith("case ")) continue
        val name = hexText(case.removePrefix("case "))
        val ansi = hexText(lines[index++].removePrefix("ansi "))
        val wanted = mutableListOf<DevTerminalLine>()
        while (lines[index] != "end") {
            val parts = lines[index++].split(" ")
            val runCount = parts[2].toInt()
            val runs = mutableListOf<DevTerminalRun>()
            repeat(runCount) {
                val run = lines[index++].split(" ")
                runs.add(DevTerminalRun(
                    text = hexText(run[1]),
                    bold = run[2] == "1",
                    underline = run[3] == "1",
                    italic = run[4] == "1",
                    fg = color(run[5]),
                    bg = color(run[6]),
                ))
            }
            wanted.add(DevTerminalLine(runs))
        }
        index += 1
        count += 1
        val actual = DevTerminal.render(ansi)
        if (actual != wanted) {
            failures += 1
            println("FAIL: $name")
            println("  wanted $wanted")
            println("  actual $actual")
        }
    }
    if (failures > 0) {
        println("$failures fixture case(s) failed")
        kotlin.system.exitProcess(1)
    }
    println("$count terminal fixtures rendered exactly")
}
