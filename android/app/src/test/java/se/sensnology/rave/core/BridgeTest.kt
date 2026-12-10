package se.sensnology.rave.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeTest {
    @Test
    fun parsesPageMessages() {
        assertEquals(PageMessage.Ready, BridgeProtocol.parse("""{"type":"ready"}"""))
        assertEquals(PageMessage.PushEnable, BridgeProtocol.parse("""{"type":"push-enable"}"""))
        assertEquals(PageMessage.PushDisable, BridgeProtocol.parse("""{"type":"push-disable"}"""))
        assertEquals(PageMessage.PushRegistered(true, null), BridgeProtocol.parse("""{"type":"push-registered","ok":true}"""))
        assertEquals(
            PageMessage.PushRegistered(false, "relay_down"),
            BridgeProtocol.parse("""{"type":"push-registered","ok":false,"error":"relay_down"}"""),
        )
        assertEquals(PageMessage.CanGoBack(true), BridgeProtocol.parse("""{"type":"can-go-back","value":true}"""))
        assertEquals(PageMessage.BackResult(false), BridgeProtocol.parse("""{"type":"back-result","handled":false}"""))
    }

    @Test
    fun ignoresMalformedOrUnknownMessages() {
        listOf(
            null, "", "ready", "[]", "{}", """{"type":"eval"}""",
            """{"type":"can-go-back","value":"yes"}""",
            """{"type":"push-registered"}""",
            """{"type":"back-result"}""",
            """{"type":"download-chunk","seq":0}""",
        ).forEach { assertNull(it, BridgeProtocol.parse(it)) }
    }

    @Test
    fun buildsAppMessages() {
        val compose = JSONObject(
            BridgeProtocol.compose(
                ComposeRequest(
                    to = listOf("a@example.com"),
                    subject = "S",
                    body = "B",
                    attachments = listOf(Attachment("a.txt", "text/plain", "hej".toByteArray())),
                ),
            ),
        )
        assertEquals("compose", compose.getString("type"))
        assertEquals("a@example.com", compose.getJSONArray("to").getString(0))
        assertEquals(0, compose.getJSONArray("cc").length())
        assertEquals(0, compose.getJSONArray("bcc").length())
        assertEquals("S", compose.getString("subject"))
        val att = compose.getJSONArray("attachments").getJSONObject(0)
        assertEquals("a.txt", att.getString("name"))
        assertEquals("text/plain", att.getString("type"))
        assertEquals("aGVq", att.getString("data"))
        assertEquals(false, compose.has("share"))
        assertEquals(true, JSONObject(BridgeProtocol.compose(ComposeRequest(body = "B", share = true))).getBoolean("share"))

        val reg = JSONObject(BridgeProtocol.pushRegistration("dev", "ref", "pk", "au", "Pixel"))
        assertEquals("push-registration", reg.getString("type"))
        assertEquals(listOf("dev", "ref", "pk", "au", "Pixel"), listOf("device_id", "push_ref", "p256dh", "auth", "name").map { reg.getString(it) })

        assertEquals("#/mail/INBOX/1", JSONObject(BridgeProtocol.open("#/mail/INBOX/1")).getString("hash"))
        assertEquals("back", JSONObject(BridgeProtocol.back()).getString("type"))
    }

    @Test
    fun hashesFromOutsideAreChecked() {
        assertTrue(BridgeProtocol.isSafeHash("#/mail/INBOX/42"))
        assertFalse(BridgeProtocol.isSafeHash("javascript:alert(1)"))
        assertFalse(BridgeProtocol.isSafeHash("#/a b"))
        assertFalse(BridgeProtocol.isSafeHash("#x"))
        assertFalse(BridgeProtocol.isSafeHash(null))
    }

    @Test
    fun queuesUntilReadyAndAgainAfterNavigation() {
        val q = OutboundQueue(maxQueued = 3)
        val sent = mutableListOf<String>()
        q.send("a")
        q.send("b")
        assertFalse(q.isReady)
        assertTrue(sent.isEmpty())
        q.onReady { sent += it }
        assertEquals(listOf("a", "b"), sent)
        q.send("c")
        assertEquals(listOf("a", "b", "c"), sent)

        q.onPageGone()
        q.send("d")
        assertEquals(listOf("d"), q.queued)
        val sent2 = mutableListOf<String>()
        q.onReady { sent2 += it }
        assertEquals(listOf("d"), sent2)
        assertEquals(listOf("a", "b", "c"), sent)
    }

    @Test
    fun dropsTheOldestBeyondTheCap() {
        val q = OutboundQueue(maxQueued = 2)
        listOf("1", "2", "3").forEach { q.send(it) }
        assertEquals(listOf("2", "3"), q.queued)
        q.clear()
        assertTrue(q.queued.isEmpty())
    }

    @Test
    fun resumeMessage() {
        assertEquals("resume", JSONObject(BridgeProtocol.resume()).getString("type"))
    }

    @Test
    fun resumeSignalOnlyAfterALongPause() {
        val signal = ResumeSignal(afterMs = 30_000)
        assertFalse(signal.onResume(1_000)) // first start: never paused
        signal.onPause(10_000)
        assertFalse(signal.onResume(20_000)) // a short switch (dialog, file chooser)
        signal.onPause(20_000)
        assertTrue(signal.onResume(50_000))
        assertFalse(signal.onResume(60_000)) // only once per pause
    }
}
