package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectTest {
    @Test
    fun transientLoadErrors() {
        assertTrue(LoadError.isTransient(LoadError.ERROR_UNKNOWN, "net::ERR_NETWORK_CHANGED"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_HOST_LOOKUP, "net::ERR_NAME_NOT_RESOLVED"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_HOST_LOOKUP, "net::ERR_INTERNET_DISCONNECTED"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_CONNECT, "net::ERR_CONNECTION_REFUSED"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_CONNECT, "net::ERR_CONNECTION_RESET"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_TIMEOUT, "net::ERR_CONNECTION_TIMED_OUT"))
        assertTrue(LoadError.isTransient(LoadError.ERROR_TIMEOUT, "net::ERR_TIMED_OUT"))
        // Without a net error name, by the WebView's code.
        assertTrue(LoadError.isTransient(LoadError.ERROR_HOST_LOOKUP, null))
        assertTrue(LoadError.isTransient(LoadError.ERROR_TIMEOUT, "Timeout"))
        // Not the network: certificates, blocked or unknown errors.
        assertFalse(LoadError.isTransient(LoadError.ERROR_FAILED_SSL_HANDSHAKE, "net::ERR_CERT_AUTHORITY_INVALID"))
        assertFalse(LoadError.isTransient(LoadError.ERROR_UNKNOWN, "net::ERR_BLOCKED_BY_CLIENT"))
        assertFalse(LoadError.isTransient(LoadError.ERROR_UNKNOWN, null))
    }

    @Test
    fun loadErrorLabels() {
        assertEquals("ERR_NETWORK_CHANGED", LoadError.label(LoadError.ERROR_UNKNOWN, "net::ERR_NETWORK_CHANGED"))
        assertEquals("ERROR_HOST_LOOKUP", LoadError.label(LoadError.ERROR_HOST_LOOKUP, "Host not found"))
        assertEquals("ERROR -15", LoadError.label(-15, null))
    }

    @Test
    fun transientErrorsAreRetriedQuietlyBeforeTheErrorShows() {
        val r = Reconnect()
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.RetrySilently(3_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.ShowError, r.onLoadError(transient = true))
        // The next try gets its quiet retries again.
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
    }

    @Test
    fun otherErrorsShowAtOnce() {
        assertEquals(Reconnect.OnError.ShowError, Reconnect().onLoadError(transient = false))
    }

    @Test
    fun aLoadedPageStartsOver() {
        val r = Reconnect()
        r.onLoadError(transient = true)
        r.onLoadError(transient = true)
        r.onLoaded()
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
    }

    @Test
    fun automaticTriesBackOffAndStop() {
        val r = Reconnect(maxAutoTries = 7)
        val delays = generateSequence { r.nextAutoDelay() }.toList()
        assertEquals(listOf(2_000L, 5_000L, 10_000L, 30_000L, 60_000L, 60_000L, 60_000L), delays)
        assertNull(r.nextAutoDelay())
        // A network change, the foreground or the button: from the start again.
        r.restartBackoff()
        assertEquals(2_000L, r.nextAutoDelay())
    }

    @Test
    fun theWebViewIsRecreatedWhenTheServerAnswersButLoadsStillFail() {
        val r = Reconnect()
        r.onProbe(ok = true)
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.Recreate, r.onLoadError(transient = true))
        // Once: the new WebView's failures need a new probe that reaches the server.
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.RetrySilently(3_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.ShowError, r.onLoadError(transient = true))
    }

    @Test
    fun noRecreateWhenTheServerDoesNotAnswerOrThePageLoaded() {
        val r = Reconnect()
        r.onProbe(ok = false)
        repeat(3) { r.onLoadError(transient = true) }
        r.onProbe(ok = true)
        r.onLoaded()
        assertEquals(Reconnect.OnError.RetrySilently(1_000), r.onLoadError(transient = true))
        assertEquals(Reconnect.OnError.RetrySilently(3_000), r.onLoadError(transient = true))
    }

    @Test
    fun networkChangesWorthATry() {
        val wifi = NetworkInfo(wifi = true, validated = true, dnsServers = listOf("192.0.2.1"))
        val vpnWifi = NetworkInfo(wifi = true, vpn = true, validated = true, dnsServers = listOf("100.64.0.1"))
        val vpnCell = vpnWifi.copy(wifi = false, cellular = true)
        assertTrue(wifi.isChangeFrom(null))
        assertFalse(wifi.isChangeFrom(wifi))
        assertTrue(vpnCell.isChangeFrom(vpnWifi))
        assertTrue(vpnWifi.isChangeFrom(vpnWifi.copy(dnsServers = emptyList())))
        assertTrue(vpnWifi.isChangeFrom(vpnWifi.copy(validated = false)))
        // Losing validation is not a reason to try.
        assertFalse(vpnWifi.copy(validated = false).isChangeFrom(vpnWifi))
        assertEquals("VPN over mobile data, validated, DNS 100.64.0.1", vpnCell.describe())
        assertEquals("Wi-Fi, validated, DNS 192.0.2.1", wifi.describe())
        assertEquals("other network, not validated, no DNS", NetworkInfo().describe())
    }
}
