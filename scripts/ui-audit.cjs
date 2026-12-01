#!/usr/bin/env node
// UI audit for CI: serves a built site (dist-internal or dist-public) on 127.0.0.1 and checks every page at
// desktop (1440x900) and phone (390x844) width with axe-core (WCAG 2.2 AA + best practice) and the Impeccable
// detector. Exit 1 if either finds anything. Nothing here leaves the machine: the server binds to 127.0.0.1.
//
// usage: node scripts/ui-audit.cjs <dist-dir> <page> [page ...]
// env:   CI_TOOLS   dir with node_modules/{playwright-core,axe-core} and bin/impeccable (default /opt/ci-tools)
//        CHROMIUM   browser binary (default /usr/bin/chromium)
//        AUDIT_OUT  screenshot dir (optional)
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const TOOLS = process.env.CI_TOOLS || '/opt/ci-tools';
const { chromium } = require(path.join(TOOLS, 'node_modules/playwright-core'));
const AXE = fs.readFileSync(path.join(TOOLS, 'node_modules/axe-core/axe.min.js'), 'utf8');
const IMPECCABLE = path.join(TOOLS, 'bin/impeccable');
const [dist, ...pages] = process.argv.slice(2);
if (!dist || !pages.length) { console.error('usage: ui-audit.cjs <dist-dir> <page> [page ...]'); process.exit(2); }
const root = path.resolve(dist);
// Static server: Python's http.server (on badger and flynn). The Impeccable engine's browser never finishes loading
// pages from a bare node:http server, while http.server works, so CI uses the proven one.
function serve() {
  return new Promise((resolve, reject) => {
    const net = require('node:net');
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => {
        const child = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
        const t0 = Date.now();
        const tryIt = () => http.get(`http://127.0.0.1:${port}/`, (r) => { r.resume(); resolve({ child, port }); })
          .on('error', () => (Date.now() - t0 > 10000 ? reject(new Error('static server did not start')) : setTimeout(tryIt, 200)));
        tryIt();
      });
    });
  });
}
let server = null;

(async () => {
  server = await serve();
  const base = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox'] });
  let problems = 0;
  for (const [vp, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport: size, isMobile: vp === 'phone', hasTouch: vp === 'phone', bypassCSP: true });
    for (const p of pages) {
      const page = await ctx.newPage();
      await page.goto(base + p, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForTimeout(800);
      if (process.env.AUDIT_OUT) await page.screenshot({ path: path.join(process.env.AUDIT_OUT, `${(p.replace(/\//g, '') || 'home')}-${vp}.png`), fullPage: true });
      await page.addScriptTag({ content: AXE });
      const v = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }))
        .violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, help: x.help, where: x.nodes.slice(0, 2).map((n) => n.target.join(' ')) })));
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      for (const x of v) { problems++; console.log(`AXE  [${x.impact}] ${p} (${vp}) ${x.id} x${x.n}: ${x.help} | ${x.where.join(' ; ')}`); }
      if (overflowX) { problems++; console.log(`LAYOUT ${p} (${vp}): horizontal scroll`); }
      if (!v.length && !overflowX) console.log(`ok   ${p} (${vp})`);
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();
  for (const p of pages) {
    for (const vpArg of ['1280x800', '390x844']) {
      try {
        execFileSync(IMPECCABLE, ['detect', '--quiet', '--no-advisory', '--viewport', vpArg, base + p], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, IMPECCABLE_NO_TELEMETRY: '1', DO_NOT_TRACK: '1' } });
        console.log(`ok   ${p} (impeccable ${vpArg})`);
      } catch (e) {
        problems++;
        let detail = '';
        try { detail = execFileSync(IMPECCABLE, ['detect', '--no-advisory', '--viewport', vpArg, base + p], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, IMPECCABLE_NO_TELEMETRY: '1', DO_NOT_TRACK: '1' } }); }
        catch (e2) { detail = `${e2.stdout || ''}${e2.stderr || ''}`; }
        const lines = detail.split('\n').filter((l) => /^\s+\[/.test(l)).map((l) => l.trim());
        console.log(`IMP  ${p} (impeccable ${vpArg}) exit ${e.status}: ${lines.join(' ; ') || String(e.stderr || '').trim().slice(0, 300)}`);
      }
    }
  }
  server.child.kill();
  console.log(problems ? `\n${problems} problem(s)` : '\nUI audit clean');
  process.exit(problems ? 1 : 0);
})().catch((e) => { console.error(e); if (server) server.child.kill(); process.exit(1); });
