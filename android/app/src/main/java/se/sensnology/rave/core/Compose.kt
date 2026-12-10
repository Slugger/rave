package se.sensnology.rave.core

import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets
import java.util.Locale

/** A file for the compose message, already read into memory. */
class Attachment(val name: String, val type: String, val data: ByteArray)

/** What the page's compose gets: never sent by the app, only opened as a draft. */
data class ComposeRequest(
    val to: List<String> = emptyList(),
    val cc: List<String> = emptyList(),
    val bcc: List<String> = emptyList(),
    val subject: String? = null,
    val body: String? = null,
    val attachments: List<Attachment> = emptyList(),
    /** From the share sheet (not a mailto: link): the web app may offer a chat instead. */
    val share: Boolean = false,
) {
    fun isEmpty(): Boolean =
        to.isEmpty() && cc.isEmpty() && bcc.isEmpty() && subject.isNullOrEmpty() && body.isNullOrEmpty() &&
            attachments.isEmpty()
}

/** RFC 6068 `mailto:` URIs. `+` is a literal plus here, not a space. */
object Mailto {
    data class Parsed(
        val to: List<String>,
        val cc: List<String>,
        val bcc: List<String>,
        val subject: String?,
        val body: String?,
    )

    fun parse(uri: String): Parsed? {
        if (!uri.regionMatches(0, "mailto:", 0, 7, ignoreCase = true)) return null
        val rest = uri.substring(7).substringBefore('#')
        val q = rest.indexOf('?')
        val path = if (q < 0) rest else rest.substring(0, q)
        val query = if (q < 0) "" else rest.substring(q + 1)
        val to = splitAddresses(percentDecode(path)).toMutableList()
        val cc = mutableListOf<String>()
        val bcc = mutableListOf<String>()
        var subject: String? = null
        var body: String? = null
        for (pair in query.split('&')) {
            if (pair.isEmpty()) continue
            val eq = pair.indexOf('=')
            val key = percentDecode(if (eq < 0) pair else pair.substring(0, eq)).lowercase(Locale.ROOT)
            val value = percentDecode(if (eq < 0) "" else pair.substring(eq + 1))
            when (key) {
                "to" -> to += splitAddresses(value)
                "cc" -> cc += splitAddresses(value)
                "bcc" -> bcc += splitAddresses(value)
                "subject" -> if (subject == null) subject = value
                "body" -> if (body == null) body = value
            }
        }
        return Parsed(to, cc, bcc, subject, body)
    }

    private fun splitAddresses(value: String): List<String> =
        value.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    /** Percent-decoding as UTF-8; malformed escapes are kept as they are. */
    fun percentDecode(s: String): String {
        if (!s.contains('%')) return s
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '%' && i + 3 <= s.length) {
                val v = s.substring(i + 1, i + 3).toIntOrNull(16)
                if (v != null && s[i + 1] != '+' && s[i + 1] != '-') {
                    out.write(v)
                    i += 3
                    continue
                }
            }
            val n = if (Character.isHighSurrogate(c) && i + 1 < s.length) 2 else 1
            out.write(s.substring(i, i + n).toByteArray(StandardCharsets.UTF_8))
            i += n
        }
        return String(out.toByteArray(), StandardCharsets.UTF_8)
    }
}

/** The parts of a share/mailto intent, read out by the activity; merged by [ComposeMerge]. */
data class IntentParts(
    val mailtoUri: String? = null,
    val extraTo: List<String> = emptyList(),
    val extraCc: List<String> = emptyList(),
    val extraBcc: List<String> = emptyList(),
    val extraSubject: String? = null,
    val extraText: String? = null,
    /** EXTRA_HTML_TEXT, already turned into plain text by the caller. */
    val extraHtmlAsText: String? = null,
)

object ComposeMerge {
    const val MAX_RECIPIENTS = 100
    const val MAX_ADDRESS = 320
    const val MAX_SUBJECT = 1000
    const val MAX_BODY = 100_000

    /**
     * One draft from a mailto URI and intent extras: recipients from both (in order, without
     * duplicates), the subject and text of the extras before the URI's.
     */
    fun merge(parts: IntentParts, attachments: List<Attachment> = emptyList()): ComposeRequest {
        val mailto = parts.mailtoUri?.let { Mailto.parse(it) }
        val to = recipients((mailto?.to ?: emptyList()) + parts.extraTo)
        val cc = recipients((mailto?.cc ?: emptyList()) + parts.extraCc)
        val bcc = recipients((mailto?.bcc ?: emptyList()) + parts.extraBcc)
        val subject = firstNonBlank(parts.extraSubject, mailto?.subject)?.let { oneLine(it).take(MAX_SUBJECT) }
        val body = firstNonBlank(parts.extraText, mailto?.body, parts.extraHtmlAsText)?.take(MAX_BODY)
        return ComposeRequest(to, cc, bcc, subject, body, attachments)
    }

    private fun firstNonBlank(vararg values: String?): String? = values.firstOrNull { !it.isNullOrBlank() }

    private fun oneLine(s: String): String = s.replace(Regex("[\\r\\n]+"), " ").trim()

    private fun recipients(list: List<String>): List<String> {
        val seen = HashSet<String>()
        val out = ArrayList<String>()
        for (raw in list) {
            val address = oneLine(raw).filterNot { it.isISOControl() }
            if (address.isEmpty() || address.length > MAX_ADDRESS) continue
            if (seen.add(address.lowercase(Locale.ROOT))) out += address
            if (out.size == MAX_RECIPIENTS) break
        }
        return out
    }
}
