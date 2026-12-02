// Throwaway test (not part of the app): which native macOS glass/blur combos
// can give the island a Control Center look? Shows a colourful backdrop, then
// for each case a screen layer + a Liquid Glass panel, and screenshots each
// into OUT. Run from spark-clone/: npx electron scripts/glass-test.cjs
const { app, BrowserWindow, screen } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const OUT = path.join(os.homedir(), 'Developer/Projects/spark-clone/glass-test');
const lg = require('electron-liquid-glass');
const glass = lg.default ?? lg;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const BACKDROP = `<html><body style="margin:0;overflow:hidden;font:800 120px/1 -apple-system;background:
 radial-gradient(28% 40% at 70% 30%, #ffcf3f, transparent 70%),
 radial-gradient(30% 45% at 85% 70%, #ff4f8b, transparent 70%),
 radial-gradient(35% 50% at 40% 80%, #19c3a6, transparent 70%),
 radial-gradient(40% 60% at 25% 35%, #3d6bff, transparent 70%),
 linear-gradient(135deg,#5b3df5,#ff6a3d 55%,#ffd23f)">
 <div style="position:absolute;left:8%;top:22%;color:#fff">Good morning</div>
 <div style="position:absolute;left:30%;top:45%;font-size:28px;font-weight:500;color:#111;background:#fff;padding:20px;width:40%;line-height:1.6">
 Sharp text behind the panel, to see whether the glass edge bends it. The quick brown fox jumps over the lazy dog. 0123456789</div>
 <div style="position:absolute;left:55%;top:20%;width:120px;height:120px;border-radius:24px;background:#30d158"></div>
 <div style="position:absolute;left:62%;top:58%;width:160px;height:160px;border-radius:50%;background:#00e0ff"></div>
</body></html>`;

const PANEL = `<html><body style="margin:0;background:transparent;font:500 15px -apple-system;color:#fff;-webkit-font-smoothing:antialiased">
 <div style="padding:22px 26px"><b>Important</b> 8 &nbsp;&nbsp; Calendar 1 &nbsp;&nbsp; Docs 1 <span style="float:right">Unread · All accounts</span></div>
 <div style="padding:6px 26px;opacity:.7;font-size:11px;letter-spacing:.08em">NEW NOTIFICATIONS</div>
 <div style="margin:4px 10px;padding:12px 16px;border-radius:999px;background:rgb(255 255 255/.14)">Maya Okafor — Re: Q1 roadmap review</div>
 <div style="padding:12px 26px">James Patel — Feedback on your client presentation</div>
 <div style="padding:12px 26px">Laura Chen — Coffee next week?</div>
</body></html>`;

function win(opts) {
  return new BrowserWindow({
    show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, focusable: false, skipTaskbar: true, type: 'panel', ...opts,
  });
}
async function load(w, html) {
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}
async function addGlass(w, radius, variant) {
  const id = glass.addView(w.getNativeWindowHandle(), { cornerRadius: radius });
  if (variant !== undefined) {
    try { glass.unstable_setVariant(id, variant); } catch (e) { console.log('variant failed', e.message); }
  }
  return id;
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log('glass supported:', glass.isGlassSupported());
  const d = screen.getPrimaryDisplay();
  const B = d.bounds;
  const bd = new BrowserWindow({ ...B, show: false, frame: false, backgroundColor: '#000' });
  await load(bd, BACKDROP);
  bd.setBounds(B);
  bd.show();
  await wait(800);

  const pw = 820, ph = 330;
  const panelBounds = { x: B.x + Math.round((B.width - pw) / 2), y: B.y + Math.round(B.height * 0.4), width: pw, height: ph };

  const screenCases = [
    ['none', null],
    ['vib-fullscreen-ui', { vibrancy: 'fullscreen-ui' }],
    ['vib-hud', { vibrancy: 'hud' }],
    ['vib-under-window', { vibrancy: 'under-window' }],
    ['vib-popover', { vibrancy: 'popover' }],
    ['lg-regular', { liquid: 0 }],
    ['lg-clear', { liquid: 1 }],
    ['lg-v2', { liquid: 2 }],
    ['lg-v5', { liquid: 5 }],
  ];
  const panelCases = [['panel-regular', 0], ['panel-clear', 1]];

  for (const [sname, s] of screenCases) {
    let sw = null;
    if (s) {
      sw = win(s.vibrancy ? { vibrancy: s.vibrancy, visualEffectState: 'active' } : {});
      sw.setAlwaysOnTop(true, 'pop-up-menu', -1);
      sw.setIgnoreMouseEvents(true);
      await load(sw, '<html><body style="background:transparent"></body></html>');
      if (s.liquid !== undefined) await addGlass(sw, 0, s.liquid);
      sw.setBounds(B);
      sw.showInactive();
    }
    for (const [pname, pv] of panelCases) {
      const p = win({});
      p.setAlwaysOnTop(true, 'pop-up-menu');
      await load(p, PANEL);
      await addGlass(p, 32, pv);
      p.setBounds(panelBounds);
      p.showInactive();
      await wait(1200);
      const file = path.join(OUT, `${sname}__${pname}.png`);
      try {
        execFileSync('screencapture', ['-x', '-D', '1', file]);
        console.log('saved', file);
      } catch (e) {
        console.log('screencapture failed', e.message);
      }
      p.destroy();
      await wait(200);
    }
    if (sw) sw.destroy();
    await wait(200);
  }
  console.log('done');
  app.quit();
});
