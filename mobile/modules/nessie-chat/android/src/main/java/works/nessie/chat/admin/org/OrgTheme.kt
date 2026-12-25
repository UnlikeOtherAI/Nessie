package works.nessie.chat

import java.util.Locale
import kotlin.math.*
import org.json.JSONObject

/**
 * The colours an organisation chose, and what they do to the text on them. The server derives and refuses with
 * the same formula (`packages/schemas/src/organization-theme.ts`), so both ends must give one answer.
 * A null [sidebar] is derived from the accent.
 */
internal data class OrgTheme(val dark: Boolean, val accent: String, val surface: String, val sidebar: String?) {
    val body: JSONObject get() = orgBody("appearance" to if (dark) "dark" else "light", "accent" to accent,
        "surface" to surface, "sidebar" to sidebar)

    companion object {
        /** The most neutral place to start, and valid as it stands. */
        val starting = OrgTheme(false, "#2563eb", "#f8fafc", null)

        fun of(saved: JSONObject): OrgTheme? = if (saved.text("accent").isEmpty()) null else OrgTheme(
            saved.text("appearance") == "dark", saved.text("accent"), saved.text("surface"),
            saved.text("sidebar").ifEmpty { null })
    }
}

/** A finding about a palette. A [blocking] one keeps it from being saved. */
internal class OrgThemeCheck(val id: String, val blocking: Boolean, val ratio: Double? = null)

internal class OrgThemeResult(theme: OrgTheme) {
    val sidebar: String
    val text: String
    val secondary: String
    val link: String
    val onAccent: String
    val checks: List<OrgThemeCheck>
    val valid: Boolean get() = checks.none { it.blocking }

    init {
        val dark = theme.dark
        val main = theme.surface
        val surface = OrgOklch.of(main)
        val accent = OrgOklch.of(theme.accent)
        sidebar = theme.sidebar ?: (
            if (dark) OrgOklch(surface.light - 0.02, min(0.04, max(accent.chroma * 0.4, 0.015)), accent.hue)
            else OrgOklch(min(1.0, surface.light + 0.02), min(0.01, surface.chroma), accent.hue)
            ).hex
        val side = OrgOklch.of(sidebar)
        val hue = if (theme.sidebar != null && side.chroma >= 0.01) side.hue else accent.hue
        val rail = OrgOklch(side.light + if (dark) 0.04 else -0.04,
            min(if (dark) 0.1 else 0.04, side.chroma * 1.6 + 0.01), hue).hex
        val panel = (if (dark) OrgOklch(surface.light + 0.04, surface.chroma, surface.hue)
            else OrgOklch(min(1.0, surface.light + 0.02), surface.chroma * 0.5, surface.hue)).hex
        val step = if (dark) 0.02 else -0.02
        text = OrgOklch(if (dark) 0.92 else 0.23, if (dark) 0.005 else min(0.02, side.chroma), hue)
            .solved(step, listOf(main, panel), 7.0)
        secondary = OrgOklch(if (dark) 0.66 else 0.53, if (dark) 0.015 else 0.02, hue)
            .solved(step, listOf(main, panel, sidebar, rail), 4.5)
        link = accent.solved(step, listOf(main, panel), 4.5)
        onAccent = if (orgContrast(theme.accent, "#ffffff") >= 4.5) "#ffffff" else "#000000"
        checks = buildList {
            if (if (dark) surface.light > 0.35 else surface.light < 0.85) add(OrgThemeCheck("surface-band", true))
            if (surface.chroma > 0.05) add(OrgThemeCheck("surface-chroma", true))
            if (theme.sidebar != null && (if (dark) side.light > 0.36 else side.light < 0.8)) {
                add(OrgThemeCheck("sidebar-band", true))
            }
            for ((id, against, blocking) in listOf(Triple("accent-on-main", main, true),
                Triple("accent-on-panel", panel, true), Triple("accent-on-sidebar", sidebar, false))) {
                val ratio = orgContrast(theme.accent, against)
                if (ratio < 3) add(OrgThemeCheck(id, blocking, ratio))
            }
            val apart = abs(accent.hue - OrgOklch.of(if (dark) "#ef4444" else "#dc2626").hue)
            if (accent.chroma >= 0.08 && min(apart, 360 - apart) <= 18) add(OrgThemeCheck("accent-near-danger", false))
        }
    }
}

/** How far apart two colours are in lightness, 1 to 21, as WCAG measures it. */
internal fun orgContrast(first: String, second: String): Double {
    fun luminance(hex: String) = orgLinear(hex).let { (r, g, b) -> 0.2126 * r + 0.7152 * g + 0.0722 * b }
    val one = luminance(first)
    val other = luminance(second)
    return (max(one, other) + 0.05) / (min(one, other) + 0.05)
}

private fun orgLinear(hex: String): Triple<Double, Double, Double> {
    val value = hex.removePrefix("#").toIntOrNull(16) ?: 0
    fun channel(shift: Int): Double {
        val part = ((value shr shift) and 0xff) / 255.0
        return if (part <= 0.04045) part / 12.92 else ((part + 0.055) / 1.055).pow(2.4)
    }
    return Triple(channel(16), channel(8), channel(0))
}

/** A colour by how light, how strong and which hue it looks. Björn Ottosson's published OKLab matrices. */
private class OrgOklch(val light: Double, val chroma: Double, val hue: Double) {
    /** Out of the screen's range it gives up chroma in steps and keeps its lightness and hue. */
    val hex: String get() {
        var chroma = max(0.0, chroma)
        while (chroma > 0) {
            val linear = linear(chroma)
            if (linear.all { it >= -1e-6 && it <= 1 + 1e-6 }) return written(linear)
            chroma -= 0.005
        }
        return written(linear(0.0))
    }

    /** Steps the lightness until the colour clears [floor] on every surface it lands on. */
    fun solved(step: Double, surfaces: List<String>, floor: Double): String {
        var candidate = hex
        for (index in 1..40) {
            if (surfaces.all { orgContrast(candidate, it) >= floor }) break
            val next = light + step * index
            if (next <= 0 || next >= 1) break
            candidate = OrgOklch(next, chroma, hue).hex
        }
        return candidate
    }

    private fun linear(chroma: Double): List<Double> {
        val light = light.coerceIn(0.0, 1.0)
        val across = cos(hue * PI / 180) * chroma
        val up = sin(hue * PI / 180) * chroma
        val l = (light + 0.3963377774 * across + 0.2158037573 * up).pow(3)
        val m = (light - 0.1055613458 * across - 0.0638541728 * up).pow(3)
        val s = (light - 0.0894841775 * across - 1.291485548 * up).pow(3)
        return listOf(
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        )
    }

    private fun written(linear: List<Double>) = "#" + linear.joinToString("") { part ->
        val shown = if (part <= 0.0031308) 12.92 * part else 1.055 * part.pow(1 / 2.4) - 0.055
        String.format(Locale.ROOT, "%02x", (shown.coerceIn(0.0, 1.0) * 255).roundToInt())
    }

    companion object {
        fun of(hex: String): OrgOklch {
            val (r, g, b) = orgLinear(hex)
            val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
            val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
            val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
            val across = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
            val up = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
            return OrgOklch(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, hypot(across, up),
                (atan2(up, across) * 180 / PI + 360) % 360)
        }
    }
}
