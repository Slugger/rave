package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class MiscTest {
    @Test
    fun healthOfRaveAndOfAProxy() {
        assertEquals(
            Health.Rave("ok", "https://relay.example.com"),
            Health.parse(200, "application/json", """{"status":"ok","native_push_relay":"https://relay.example.com/"}""", null),
        )
        assertEquals(Health.Rave("ok", null), Health.parse(200, "application/json", """{"status":"ok","capabilities":[]}""", null))
        assertEquals(Health.Rave("ok", null), Health.parse(200, "application/json", """{"status":"ok","native_push_relay":"http://relay.example.com"}""", null))
        assertEquals(Health.Rave("ok", null), Health.parse(200, "application/json", """{"status":"ok","native_push_relay":"off"}""", null))
        val proxy = Health.parse(200, "text/html", "<html>Sign in</html>", "https://auth.example.com/login")
        assertEquals(Health.NotRave(200, "text/html", "https://auth.example.com/login"), proxy)
        assertTrue(Health.parse(200, "application/json", """{"foo":1}""", null) is Health.NotRave)
        assertTrue(Health.parse(502, "application/json", """{"status":"ok"}""", null) is Health.NotRave)
    }

    @Test
    fun pushPayloads() {
        val p = PushPayload.parse("""{"title":"Clas – Jul","body":"Inbox","tag":"rav-INBOX","hash":"#/mail/INBOX/42"}""")!!
        assertEquals("Clas – Jul", p.title)
        assertEquals("#/mail/INBOX/42", p.hash)
        assertEquals(false, p.isReminder)
        val r = PushPayload.parse("""{"title":"Möte","body":"","tag":"t","hash":"javascript:x","kind":"reminder","start":"2026-12-06T09:30:00+01:00","location":"Rum 3"}""")!!
        assertTrue(r.isReminder)
        assertEquals("", r.hash)
        assertNull(PushPayload.parse("not json"))
    }

    @Test
    fun reminderBodies() {
        val words = ReminderText.Words("Now", { "In $it min" }, { "In $it h" })
        val start = ReminderText.parseStart("2026-12-06T09:30:00+01:00")!!
        assertEquals(Instant.parse("2026-12-06T08:30:00Z"), start)
        val now = Instant.parse("2026-12-06T08:20:00Z")
        assertEquals("In 10 min · 09:30 · Rum 3", ReminderText.format(start, now, "09:30", "Rum 3", words))
        assertEquals("Now · 09:30", ReminderText.format(start, start.plusSeconds(60), "09:30", null, words))
        assertEquals("In 1.5 h · 09:30", ReminderText.format(start, start.minusSeconds(90 * 60), "09:30", " ", words))
        assertNull(ReminderText.parseStart("tomorrow"))
    }

    @Test
    fun contentDispositionNames() {
        assertEquals("rapport å.pdf", ContentDisposition.fileName("attachment; filename=\"x.pdf\"; filename*=UTF-8''rapport%20%C3%A5.pdf"))
        assertEquals("a \"b\".txt", ContentDisposition.fileName("attachment; filename=\"a \\\"b\\\".txt\""))
        assertEquals("plain.txt", ContentDisposition.fileName("attachment; filename=plain.txt"))
        assertNull(ContentDisposition.fileName("inline"))
        assertNull(ContentDisposition.fileName(null))
    }
}
