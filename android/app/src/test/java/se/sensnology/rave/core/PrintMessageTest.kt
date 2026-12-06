package se.sensnology.rave.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PrintMessageTest {
    private fun msg(vararg pairs: Pair<String, Any?>): String =
        JSONObject().apply { pairs.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } }.toString()

    @Test
    fun parsesPrint() {
        val html = "<!DOCTYPE html><html><body><p>Hello</p></body></html>"
        assertEquals(
            PageMessage.Print("Quarterly report", html),
            BridgeProtocol.parse(msg("type" to "print", "title" to "Quarterly report", "html" to html)),
        )
        // No subject: an empty title.
        assertEquals(PageMessage.Print("", html), BridgeProtocol.parse(msg("type" to "print", "html" to html)))
        assertEquals(PageMessage.Print("", html), BridgeProtocol.parse(msg("type" to "print", "title" to 5, "html" to html)))
    }

    @Test
    fun rejectsPrintWithoutDocument() {
        listOf(
            msg("type" to "print"),
            msg("type" to "print", "title" to "x", "html" to ""),
            msg("type" to "print", "title" to "x", "html" to "   "),
            msg("type" to "print", "title" to "x", "html" to null),
            msg("type" to "print", "title" to "x", "html" to 42),
        ).forEach { assertNull(it, BridgeProtocol.parse(it)) }
    }

    @Test
    fun takesADocumentUpToTheLimit() {
        val big = "x".repeat(5 * 1024 * 1024)
        val ok = BridgeProtocol.parse(msg("type" to "print", "title" to "Big", "html" to big))
        assertEquals(big.length, (ok as PageMessage.Print).html.length)
        assertNull(BridgeProtocol.parse(msg("type" to "print", "html" to "x".repeat(BridgeProtocol.MAX_MESSAGE_CHARS))))
    }

    @Test
    fun capsTheTitle() {
        val p = BridgeProtocol.parse(msg("type" to "print", "title" to "t".repeat(5000), "html" to "<p>x</p>")) as PageMessage.Print
        assertEquals(1000, p.title.length)
    }

    @Test
    fun namesJobs() {
        assertEquals("Rave – Quarterly report", PrintJobs.jobName("Quarterly report"))
        assertEquals("Rave", PrintJobs.jobName(""))
        assertEquals("Rave", PrintJobs.jobName(null))
        assertEquals("Rave", PrintJobs.jobName(" \n\t "))
        assertEquals("Rave – Line one line two", PrintJobs.jobName("Line one\r\n  line\u0000two"))
        val long = PrintJobs.jobName("a".repeat(200))
        assertEquals("Rave – " + "a".repeat(79) + "…", long)
    }
}
