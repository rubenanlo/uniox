import DOMPurify from "dompurify";
import { useEffect, useMemo, useRef } from "react";

/**
 * A designed email (newsletter, shipping notice, receipt) shown the way the
 * sender laid it out, like Gmail does: its own HTML and style sheet in a
 * sandboxed frame, scaled down to the screen width when the layout is wider
 * (most are 600px), and as tall as its content. No scripts run in the frame;
 * links open in a new tab.
 */

const HEAD =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline' *; font-src * data:\">" +
  '<base target="_blank">';

// The frame is sized to its content, so html and body must be as tall as the
// content, not as tall as the frame. Many newsletters (TLDR among them) set
// `html, body { height: 100% !important }`; that made the measured height
// equal the frame's own starting height (150px) and the email was cut off
// right after its header. This sheet goes last in <head> and uses `:root` /
// `html > body` so it outranks the email's own !important rules.
const FIT =
  '<style>html:root,html>body{height:auto!important;min-height:0!important;max-height:none!important}' +
  'html:root{overflow:hidden!important;background:#fff;-webkit-text-size-adjust:100%}</style>';

export function frameDoc(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: [
      "form",
      "input",
      "button",
      "select",
      "textarea",
      "iframe",
      "object",
      "embed",
      "base",
      "meta",
      "link",
    ],
    ADD_ATTR: ["target"],
  });
  if (!/<head[^>]*>/i.test(clean)) {
    return `<!doctype html><html><head>${HEAD}${FIT}</head><body>${clean}</body></html>`;
  }
  const withHead = clean.replace(/<head[^>]*>/i, (h) => h + HEAD);
  return /<\/head>/i.test(withHead)
    ? withHead.replace(/<\/head>/i, FIT + '</head>')
    : withHead.replace(/<head[^>]*>/i, (h) => h + FIT);
}

export function MailFrame({ html }: { html: string }) {
  const doc = useMemo(() => frameDoc(html), [html]);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const f = frame.current;
    const b = box.current;
    if (!f || !b) return;
    let avail = 0;
    let natural = 0;
    let raf = 0;
    const seen = new WeakSet<Document>();
    let ro: ResizeObserver | null = null;

    const measure = () => {
      const d = f.contentDocument;
      if (!d?.body || d.URL !== "about:srcdoc") return;
      const w = b.clientWidth;
      if (!w) return;
      if (w !== avail) {
        // Lay out at the screen width first: a responsive email fits there,
        // a fixed one overflows and tells us its real width.
        avail = w;
        f.style.width = `${w}px`;
        natural = 0;
      }
      const sw = Math.max(avail, d.documentElement.scrollWidth, d.body.scrollWidth);
      if (sw !== natural) {
        natural = sw;
        f.style.width = `${sw}px`;
      }
      const k = avail / natural;
      const h = Math.ceil(d.documentElement.offsetHeight);
      f.style.height = `${h}px`;
      f.style.transform = k < 1 ? `scale(${k})` : "";
      b.style.height = `${Math.ceil(h * k)}px`;
    };

    // Safari runs no listener of ours inside a frame sandboxed without
    // allow-scripts (WebKit bug 218086), so the image "load" listener below
    // never fires there and the height froze before the pictures came in,
    // cutting the email off. Measure from this side too: on the frame's own
    // load event (it fires once every image is in) and on a short poll until
    // the images are done and the height has settled.
    let poll = 0;
    let started = 0;
    let lastH = -1;
    let still = 0;
    const tick = () => {
      const d = f.contentDocument;
      measure();
      const h = d?.documentElement.offsetHeight ?? -1;
      still = h === lastH ? still + 1 : 0;
      lastH = h;
      const imagesDone = !!d && Array.from(d.images).every((i) => i.complete);
      if ((imagesDone && still >= 4) || Date.now() - started > 30000) {
        clearInterval(poll);
        poll = 0;
      }
    };
    const startPoll = () => {
      started = Date.now();
      still = 0;
      if (!poll) poll = window.setInterval(tick, 250);
    };

    // The frame's document exists before its load event, which never fires
    // while one image hangs; attach as soon as the srcdoc body is there.
    const attach = () => {
      const d = f.contentDocument;
      if (!d?.body || d.URL !== "about:srcdoc") {
        raf = requestAnimationFrame(attach);
        return;
      }
      if (seen.has(d)) return;
      seen.add(d);
      measure();
      d.addEventListener("load", measure, true); // images, fonts (not Safari)
      ro?.disconnect();
      ro = new ResizeObserver(measure);
      ro.observe(d.documentElement);
      ro.observe(b);
      startPoll();
    };
    const onLoad = () => {
      attach();
      measure();
      startPoll(); // late layout after load (web fonts, image decode)
    };
    raf = requestAnimationFrame(attach);
    f.addEventListener("load", onLoad);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(poll);
      ro?.disconnect();
      f.removeEventListener("load", onLoad);
    };
  }, [doc]);

  return (
    <div ref={box} className="mail-frame">
      <iframe
        ref={frame}
        title="Email"
        srcDoc={doc}
        // Same origin only so the app can measure it; without allow-scripts
        // nothing in the email can run.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        scrolling="no"
      />
    </div>
  );
}
