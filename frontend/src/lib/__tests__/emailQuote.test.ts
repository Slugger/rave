import { describe, expect, it } from "vitest";
import { buildForwardBodyHtml, buildReplyQuoteHtml, outgoingHtml, quotableHtml } from "../email-utils";

const OUTLOOK = `<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">
<style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style>
</head>
<body dir="ltr"><div><p>Hi,</p><p>Question about the setup.</p></div></body>
</html>`;

describe("outgoing HTML", () => {
  it("sends paragraphs as editor lines (no margin) and blank lines with a <br>", () => {
    const m = 'style="margin:0"';
    expect(outgoingHtml("<p>One</p><p></p><p>Two</p>")).toBe(`<p ${m}>One</p><p ${m}><br></p><p ${m}>Two</p>`);
    expect(outgoingHtml('<p style="text-align:center"></p>')).toBe('<p style="margin:0;text-align:center"><br></p>');
    expect(outgoingHtml('<p style="margin: 4px">x</p>')).toBe('<p style="margin: 4px">x</p>');
    expect(outgoingHtml("<p>Kept</p><pre></pre>")).toBe(`<p ${m}>Kept</p><pre></pre>`);
    expect(outgoingHtml("<pre>x</pre><param>")).toBe("<pre>x</pre><param>");
  });

  it("quotes another message's body without its document shell and styles", () => {
    const inner = quotableHtml(OUTLOOK);
    expect(inner).not.toMatch(/<style|<head|<html|<body|<meta/i);
    expect(inner).toBe("<div><p>Hi,</p><p>Question about the setup.</p></div>");
    expect(buildReplyQuoteHtml(OUTLOOK, "anna@example.com", "2026-12-11T10:03:00Z")).not.toMatch(/<style/i);
    expect(buildForwardBodyHtml(OUTLOOK, "anna@example.com", "2026-12-11T10:03:00Z", "Setup", "me@example.com")).not.toMatch(/<style/i);
  });

  it("leaves a fragment without a shell as it is", () => {
    expect(quotableHtml("<p>Just a fragment</p>")).toBe("<p>Just a fragment</p>");
  });
});
