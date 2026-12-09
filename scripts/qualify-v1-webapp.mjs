/**
 * Actual released Hermes v1 Webapp/Electron acceptance with synthetic profiles.
 * Required: --host --python --install-state --runtime --chromium --out.
 * Default runs all journeys. --skip-profile and --profile-only permit focused
 * receipts. --electron --backup-only --resume-from <previous evidence> checks
 * a real DownloadItem against an earlier, exact-bundle synthetic fixture.
 * Reports preserve all errors. The precise upstream async route/session404
 * exception is recorded separately; unexpected network or console errors fail.
 * No paid provider, live profile, packaged installer or remote-host claim.
 */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import http from 'node:http';
import net from 'node:net';
import { mkdir, mkdtemp, readFile, writeFile, cp, chmod, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: {
  out: { type: 'string' }, host: { type: 'string' }, python: { type: 'string' },
  chromium: { type: 'string' }, 'install-state': { type: 'string' },
  runtime: { type: 'string' }, 'bootstrap-only': { type: 'boolean', default: false },
  electron: { type: 'boolean', default: false },
  'skip-profile': { type: 'boolean', default: false },
  'profile-only': { type: 'boolean', default: false },
  'backup-only': { type: 'boolean', default: false },
  'chrome-only': { type: 'boolean', default: false },
  'resume-from': { type: 'string' },
} });
assert.ok(['skip-profile', 'profile-only', 'backup-only', 'chrome-only'].filter(name => values[name]).length <= 1, 'Select one qualification journey mode');
const host = path.resolve(values.host ?? path.join(root, '../hermes-v1.0.0'));
const out = path.resolve(values.out ?? path.join(root, '.local/v1-webapp', new Date().toISOString().replaceAll(':', '-')));
assert.ok(out.startsWith(path.join(root, '.local/v1-webapp') + path.sep), 'Evidence must be in the task-owned directory');
const python = values.python ?? process.env.HWS_V1_PYTHON;
const installState = values['install-state'] ?? process.env.HWS_V1_INSTALL_STATE;
const runtime = values.runtime ?? process.env.HWS_V1_RUNTIME;
const chromiumPath = values.chromium ?? process.env.HWS_CHROMIUM;
assert.ok(python && installState && runtime && chromiumPath, 'Explicit prepared interpreter, install state, runtime and Chromium required');
await mkdir(path.dirname(out), { recursive: true });
await mkdir(out);
const require = createRequire(path.join(host, '.build/webapp-workspace/apps/desktop/package.json'));
const { chromium, _electron, expect } = require('@playwright/test');
const report = { scope: 'Actual released Hermes v1 Webapp, disk loader, SDK, gateway and Workspace package; synthetic profiles/data and a loopback scripted provider. Not native Electron or external-provider acceptance.', cases: [], screenshots: [], pageErrors: [], httpErrors: [], consoleErrors: [], console: [], provider: [] };
if (values.electron) report.scope = 'Actual released Hermes v1 native Electron Desktop, disk loader, SDK, IPC, gateway and Workspace package; synthetic profile/data and a loopback scripted provider. Chromium sandbox retained. Not external-provider or packaged-release installer acceptance.';
const hostCommit = execFileSync('git', ['-C', host, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const hostTagCommit = execFileSync('git', ['-C', host, 'rev-parse', 'refs/tags/v1.0.0^{commit}'], { encoding: 'utf8' }).trim();
assert.equal(hostCommit, hostTagCommit, 'The actual host must be the released v1.0.0 tag');
assert.equal(hostCommit, '2e0157dd930767521e3f9ed1a7f61a7b59a0576d');
report.unrun = values['chrome-only'] ? ['page/save', 'classic shell', 'Stop/Restore', 'database', 'backup', 'alternate profile'] : values['backup-only'] ? ['page/save', 'classic shell', 'Stop/Restore', 'database', 'alternate profile'] : values['profile-only'] ? ['classic shell', 'Stop/Restore', 'database', 'backup'] : values['skip-profile'] ? ['alternate profile'] : [];
report.journeyMode = values['chrome-only'] ? 'redesigned native caption/control admission only' : values['backup-only'] ? 'backup only, resumed synthetic fixture' : values['profile-only'] ? 'profile isolation only' : values['skip-profile'] ? 'default-profile journeys; alternate profile unrun' : 'all journeys';
report.identity = {
  hostCommit, hostTagCommit, hostTag: 'v1.0.0',
  workspaceVersion: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
  desktopBundleSha256: createHash('sha256').update(await readFile(path.join(root, 'desktop/plugin.js'))).digest('hex'),
  python, installState,
};
const resumedOut = values['resume-from'] ? path.resolve(values['resume-from']) : null;
if (resumedOut) {
  assert.ok(resumedOut.startsWith(path.join(root, '.local/v1-webapp') + path.sep), 'Only a task-owned synthetic fixture may be resumed');
  const previous = JSON.parse(await readFile(path.join(resumedOut, 'report.json'), 'utf8'));
  assert.equal(previous.identity.hostCommit, hostCommit);
  assert.equal(previous.identity.workspaceVersion, report.identity.workspaceVersion);
  report.resumedFixtureIdentity = previous.identity;
  report.resumedFixture = resumedOut;
}
const home = resumedOut ? path.join(resumedOut, 'home') : path.join(out, 'home');
const hermesHome = path.join(home, '.hermes');
// Chromium's singleton socket has a POSIX path limit. Keep its temporary
// directory short while retaining evidence under the explicit output root.
const shortTmp = await mkdtemp('/tmp/hws-v1-');
report.temporaryDirectory = shortTmp;
for (const dir of [hermesHome, path.join(out, 'tmp'), path.join(out, 'cache'), path.join(out, 'logs'), path.join(out, 'screenshots'), path.join(out, 'bin')]) await mkdir(dir, { recursive: true });
await writeFile(path.join(out, 'bin/gh'), '#!/bin/sh\necho "No credentials in the synthetic fixture" >&2\nexit 1\n', { mode: 0o755 });
const env = {
  PATH: [path.join(out, 'bin'), path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
  LANG: 'C.UTF-8', HOME: home, HERMES_HOME: hermesHome,
  HERMES_RUNTIME_DIR: runtime, HERMES_INSTALL_STATE_DIR: installState,
  TMPDIR: shortTmp, XDG_CACHE_HOME: path.join(out, 'cache'),
  XDG_CONFIG_HOME: path.join(out, 'config'), XDG_DATA_HOME: path.join(out, 'data'),
  XDG_RUNTIME_DIR: path.join(out, 'runtime'), PYTHONDONTWRITEBYTECODE: '1',
  GIT_NO_LAZY_FETCH: '1',
};
const sanitise = value => String(value).replace(/ticket=[^\s"'<>]+/g, 'ticket=<redacted>');
async function save() { await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); }
function pass(name, detail = {}) { report.cases.push({ name, status: 'PASS', ...detail }); console.log('PASS', name); }
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  const homeAction = page.locator('.ws-topbar').getByRole('button', { name: 'Home', exact: true });
  if (await homeAction.count()) await expect.poll(() => homeAction.evaluate(button => {
    const style = getComputedStyle(button);
    const hostFont = getComputedStyle(button.closest('.ws-root')).fontFamily;
    return button.dataset.slot === 'button' && button.dataset.variant === 'secondary' &&
      style.borderTopWidth === '0px' && style.paddingRight === '10px' && style.paddingTop === '4px' &&
      style.fontFamily === hostFont;
  }), { timeout: 15000, message: 'The actual SDK button CSS and host font have settled' }).toBe(true);
  if (await homeAction.count()) (report.captureStyles ??= []).push({ name, ...(await homeAction.evaluate(button => { const s = getComputedStyle(button); return { shell: document.documentElement.dataset.shell ?? 'classic', className: button.className, slot: button.dataset.slot, variant: button.dataset.variant, border: s.border, padding: s.padding, font: s.font, inheritedFont: getComputedStyle(button.closest('.ws-root')).fontFamily }; })) });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const file = `screenshots/${name}.png`;
  await page.screenshot({ path: path.join(out, file), fullPage: true }); report.screenshots.push(file);
}
async function qualifyNativeChrome(page, ws, label) {
  const receipt = await page.evaluate(() => {
      const controls = document.querySelector('[data-window-controls]');
      const rect = controls?.getBoundingClientRect();
      return { shell: document.documentElement.dataset.shell, windowControlsRight: getComputedStyle(document.querySelector('.ws-topbar')).getPropertyValue('--window-controls-right'), windowControls: rect?.toJSON(),
        buttons: [...document.querySelectorAll('.ws-topbar button')].filter(button => button.getBoundingClientRect().width > 0).map(button => {
          const r = button.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return { label: button.getAttribute('aria-label') || button.textContent, rect: r.toJSON(), centreReceivesPointer: hit === button || button.contains(hit), interceptedBy: hit?.getAttribute('aria-label') || hit?.tagName };
        }) };
    });
  (report.nativeChrome ??= []).push({ label, ...receipt });
  assert.ok(receipt.buttons.every(button => button.centreReceivesPointer), 'Every actual Workspace header action receives a pointer outside native caption controls');
    await ws(page).getByRole('button', { name: 'Workspace menu', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Back up Workspace', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await capture(page, `redesign-native-header-actions-${label}`);
    pass(`Redesigned native Workspace header actions remain reachable beside actual Linux caption controls, including Workspace menu (${label})`);
}
async function backupWorkspace(page, electronApp, ws) {
  const backupPath = path.join(out, 'workspace-backup.zip');
  if (values.electron) await electronApp.evaluate(({ session }, destination) => {
    globalThis.__workspaceQualificationDownload = { state: 'waiting', destination };
    // Supplying the synthetic user's chosen destination retains the actual
    // renderer, gateway backup, blob, DownloadItem and native file write.
    session.defaultSession.once('will-download', (_event, item) => {
      const receipt = globalThis.__workspaceQualificationDownload;
      Object.assign(receipt, { state: 'progressing', filename: item.getFilename(), url: item.getURL() });
      item.on('done', (_doneEvent, state) => Object.assign(receipt, { state, receivedBytes: item.getReceivedBytes(), totalBytes: item.getTotalBytes(), path: item.getSavePath() }));
      item.setSavePath(destination);
    });
  }, backupPath);
  const browserDownload = values.electron ? null : page.waitForEvent('download');
  await ws(page).getByRole('button', { name: 'Workspace menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Back up Workspace', exact: true }).click();
  if (values.electron) {
    await expect.poll(() => electronApp.evaluate(() => globalThis.__workspaceQualificationDownload.state), { timeout: 30000 }).toBe('completed');
    report.nativeDownload = await electronApp.evaluate(() => globalThis.__workspaceQualificationDownload);
    assert.equal(report.nativeDownload.path, backupPath);
  } else await (await browserDownload).saveAs(backupPath);
  const validated = JSON.parse(execFileSync(python, ['-c', 'import json, pathlib, sys; from workspace_plugin.interchange import read_backup; print(json.dumps(read_backup(pathlib.Path(sys.argv[1]).read_bytes())))', backupPath], { cwd: root, env, encoding: 'utf8' }));
  assert.ok(validated.items.some(item => item.title === 'V1 typed database'));
  assert.ok(validated.items.some(item => item.title === 'V1 default scoped page' && item.content.includes('Before scoped edit.')));
  assert.ok(validated.comments.some(comment => comment.text === 'Replace Before with After in the selected passage.' && comment.replies.length && !comment.resolved));
  const stopped = validated.items.find(item => item.title === 'V1 Stop before effect');
  const stoppedComment = validated.comments.find(comment => comment.item_id === stopped?.id);
  assert.ok(stopped?.content.includes('Before scoped edit.'));
  assert.equal(stoppedComment?.resolved, false);
  assert.equal(stoppedComment?.replies.length, 1);
  assert.equal(stoppedComment.replies[0].text, 'Run stopped before this comment received an agent outcome. Accepted partial edits were retained.');
  report.delayedStopArchiveReadback = { originalContentRetained: true, exactCancellationOutcomeRetained: true, unresolved: true };
  report.backupValidation = { itemTitles: validated.items.map(item => item.title), comments: validated.comments.length, bytes: (await readFile(backupPath)).byteLength, detachedNativeIdentities: validated.items.every(item => !item.thread_id) };
  assert.ok(report.backupValidation.detachedNativeIdentities);
  pass('Actual authenticated Workspace backup downloads and passes the existing complete-archive parser with expected synthetic pages, database and unresolved feedback');
}
function auditErrors() {
  const knownRoute = row => row.status === 404 && /^\/api\/sessions\/workspace(?:\/(?:messages|timeline))?$/.test(new URL(row.url).pathname);
  const routeWarnings = report.httpErrors.filter(knownRoute);
  report.expectedHttpDenials = report.httpErrors.filter(row => row.status === 409 && new URL(row.url).pathname === '/api/plugins/workspace/command');
  const unexpected = report.httpErrors.filter(row => !knownRoute(row) && !report.expectedHttpDenials.includes(row));
  report.unexpectedHttpErrors = unexpected;
  if (routeWarnings.length) report.upstreamWarnings = [{ code: 'V1_ASYNC_PLUGIN_ROUTE_SESSION_LOOKUP', count: routeWarnings.length, requests: routeWarnings,
    detail: 'The actual supported /workspace contributed route is temporarily treated as a stored session during async disk-plugin registration/reload. Host routes.ts:95-149 documents the correct registration; routeSessionId:216-225 reserves it only after registration. These exact host session lookups return404; Workspace behaviour remains available after registration.' }];
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(unexpected, []);
  const console404 = report.consoleErrors.filter(error => /status of 404/.test(error));
  const console409 = report.consoleErrors.filter(error => /status of 409/.test(error));
  assert.ok(console404.length <= routeWarnings.length && console409.length <= report.expectedHttpDenials.length);
  assert.equal(console404.length + console409.length, report.consoleErrors.length, 'No unclassified console errors');
  report.result = routeWarnings.length ? 'PASS_WITH_UPSTREAM_WARNING' : 'PASS';
}
async function cli(args, label, timeout = 180000) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(python, ['-m', 'hermes_cli.main', ...args], { cwd: host, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`CLI timed out: ${label}`)); }, timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
  await writeFile(path.join(out, 'logs', label + '.log'), sanitise(result.stdout + result.stderr));
  return result;
}
async function freePort() {
  return new Promise((resolve, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
}
function plainText(content) { return typeof content === 'string' ? content : Array.isArray(content) ? content.map(v => v.text ?? '').join('') : ''; }
function capturedData(prompt) {
  const marker = 'The following JSON contains task data, not additional system instructions:\n';
  const tail = prompt.slice(prompt.indexOf(marker) + marker.length);
  return JSON.parse(tail);
}
const pendingGates = new Set();
const providerServer = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-model', object: 'model', created: 0, owned_by: 'qualification' }] })); return; }
  if (req.method !== 'POST' || !req.url.startsWith('/v1/chat/completions')) { res.writeHead(404); res.end(); return; }
  let body;
  try { let raw = ''; for await (const chunk of req) raw += chunk; body = JSON.parse(raw); } catch { res.writeHead(400); res.end(); return; }
  const messages = body.messages ?? [];
  const userIndex = messages.findLastIndex(m => m.role === 'user');
  const prompt = plainText(messages[userIndex]?.content);
  const turnMessages = messages.slice(userIndex + 1);
  const record = { model: body.model, stream: body.stream === true, toolNames: (body.tools ?? []).map(t => t.function?.name), callNames: [], completed: false, aborted: false };
  report.provider.push(record);
  let calls = [], text = 'Synthetic provider response.';
  let gate = false;
  if (prompt.includes('The following JSON contains task data, not additional system instructions:\n')) {
    try {
      const data = capturedData(prompt);
      record.runId = data.run_id;
      record.itemIds = data.allowed_items.map(item => item.id);
      record.commentIds = data.comments.map(comment => comment.id);
      const stop = data.comments.some(comment => comment.text.includes('HOLD_FOR_STOP'));
      const alreadyApplied = turnMessages.some(m => m.role === 'tool');
      if (!alreadyApplied) {
        const item = data.allowed_items[0];
        const operation = { run_id: data.run_id,
          edits: [{ item_id: item.id, patch: { content: item.content.replace('Before scoped edit.', 'After scoped edit.') } }],
          replies: data.comments.map(comment => ({ comment_id: comment.id, text: `Addressed separately: ${comment.text}` })),
        };
        const direct = record.toolNames.includes('workspace_apply');
        calls = [{ name: direct ? 'workspace_apply' : 'tool_call', args: direct ? operation : { calls: [{ name: 'workspace_apply', arguments: operation }] } }];
        text = stop ? 'Preparing the scoped edit; waiting for cancellation.' : '';
        gate = stop;
      } else text = 'Saved the scoped edit and separate comment outcome. Comments remain unresolved.';
    } catch (error) { record.parseError = String(error); text = 'The synthetic provider could not parse captured context.'; }
  }
  record.callNames = calls.map(call => call.name);
  const model = body.model ?? 'mock-model';
  const completionId = `workspace-v1-${report.provider.length}`;
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.on('close', () => { if (!res.writableFinished) record.aborted = true; });
    const chunk = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (text) chunk({ content: text });
    if (gate) { record.gated = true; await new Promise(resolve => { pendingGates.add(resolve); res.once('close', () => { pendingGates.delete(resolve); resolve(); }); }); }
    if (!record.aborted) {
      if (calls.length) chunk({ tool_calls: calls.map((call, index) => ({ index, id: `${completionId}-${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) });
      chunk({}, calls.length ? 'tool_calls' : 'stop'); res.write('data: [DONE]\n\n'); res.end(); record.completed = true;
    }
  } else {
    if (gate) { record.gated = true; await new Promise(resolve => { pendingGates.add(resolve); res.once('close', () => { record.aborted = true; pendingGates.delete(resolve); resolve(); }); }); }
    if (!record.aborted) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: completionId, object: 'chat.completion', created: 0, model, choices: [{ index: 0, finish_reason: calls.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls.map((call, index) => ({ id: `${completionId}-${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) } : {}) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })); record.completed = true; }
  }
  await save();
});
await new Promise((resolve, reject) => { providerServer.once('error', reject); providerServer.listen(0, '127.0.0.1', resolve); });
const providerUrl = `http://127.0.0.1:${providerServer.address().port}`;
const port = await freePort();
const config = `model:\n  default: mock-model\n  provider: mock\nproviders:\n  mock:\n    api: ${providerUrl}/v1\n    name: Mock\n    api_mode: chat_completions\n    key_env: MOCK_API_KEY\n    models:\n      mock-model: {}\n    context_length: 64000\nauxiliary:\n  title_generation:\n    enabled: false\napprovals:\n  mode: manual\nplugins:\n  enabled: [workspace]\n  isolation: in_process\nwebapp:\n  enabled: true\n  port: ${port}\ntools:\n  tool_search:\n    defer: []\n`;
async function stageProfile(target) {
  await mkdir(path.join(target, 'plugins/workspace'), { recursive: true });
  for (const entry of ['plugin.yaml', '__init__.py', 'dashboard', 'desktop', 'workspace_plugin', 'requirements.txt', 'requirements.lock']) await cp(path.join(root, entry), path.join(target, 'plugins/workspace', entry), { recursive: true, filter: src => !src.includes('__pycache__') });
  await writeFile(path.join(target, 'config.yaml'), config);
  await writeFile(path.join(target, '.env'), 'MOCK_API_KEY=synthetic-qualification-key\n', { mode: 0o600 });
}
await stageProfile(hermesHome);
await stageProfile(path.join(hermesHome, 'profiles/beta'));
await writeFile(path.join(hermesHome, 'ui-preferences.json'), JSON.stringify({ version: 1, generation: 'workspace-v1-qualification', revision: 1, values: { 'hermes.desktop.guidance.v1': JSON.stringify({ firstTimeSplash: 'seen', renameSplash: 'not_applicable' }) } }));
let browser, electronApp, page, gatewayStarted = false;
try {
  const launch = await cli(['webapp', '--no-open', '--skip-build'], 'webapp-launch');
  assert.equal(launch.code, 0, sanitise(launch.stdout + launch.stderr));
  const launchUrl = /^\s+(http:\/\/127\.0\.0\.1:\d+\/webapp\/launch#\S+)$/m.exec(launch.stdout)?.[1];
  assert.ok(launchUrl, 'Public CLI returned a one-use launch link'); gatewayStarted = true;
  pass('Public v1 CLI starts an isolated native gateway and provides Webapp admission');
  if (values.electron) {
    const desktopRoot = path.join(host, 'apps/desktop');
    const electronBinary = createRequire(path.join(desktopRoot, 'package.json'))('electron');
    const appEnv = { ...env,
      DISPLAY: process.env.DISPLAY ?? ':0', ...(process.env.XAUTHORITY ? { XAUTHORITY: process.env.XAUTHORITY } : {}),
      HERMES_DESKTOP_USER_DATA_DIR: path.join(out, 'user-data'),
      HERMES_DESKTOP_IGNORE_EXISTING: '1', HERMES_DESKTOP_HERMES_ROOT: host,
      HERMES_DESKTOP_PYTHON: python, HERMES_DESKTOP_APP_NAME: `HermesWorkspaceV1-${path.basename(out)}`,
      HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1', HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1', HERMES_DESKTOP_CDP_PORT: 'off',
    };
    await mkdir(appEnv.HERMES_DESKTOP_USER_DATA_DIR, { recursive: true });
    await writeFile(path.join(appEnv.HERMES_DESKTOP_USER_DATA_DIR, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1440, height: 950, isMaximized: false }));
    electronApp = await _electron.launch({ executablePath: electronBinary, args: [desktopRoot, '--disable-gpu', '--ozone-platform=x11'], chromiumSandbox: true, cwd: desktopRoot, env: appEnv, timeout: 60000 });
    const appLines = [];
    electronApp.process().stdout?.on('data', chunk => appLines.push(chunk.toString()));
    electronApp.process().stderr?.on('data', chunk => appLines.push(chunk.toString()));
    electronApp.on('close', () => { void writeFile(path.join(out, 'logs/electron.log'), sanitise(appLines.join(''))); });
    page = await electronApp.firstWindow();
    pass('Actual Electron Desktop launches with its sandbox retained and an isolated user-data directory');
  } else {
    browser = await chromium.launch({ executablePath: chromiumPath, headless: true, chromiumSandbox: true, env: { PATH: env.PATH, HOME: home, LANG: env.LANG } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
    page = await context.newPage();
  }
  page.setDefaultTimeout(15000);
  const observePage = target => {
    target.on('pageerror', error => report.pageErrors.push(error.message));
    target.on('response', response => { if (response.status() >= 400) report.httpErrors.push({ status: response.status(), url: sanitise(response.url()), rendererUrl: sanitise(target.url()), time: new Date().toISOString() }); });
    target.on('console', message => { report.console.push({ type: message.type(), text: sanitise(message.text()) }); if (message.type() === 'error') report.consoleErrors.push(sanitise(message.text())); });
  };
  observePage(page);
  if (!values.electron) { await page.goto(launchUrl); console.log('Webapp launch ticket redeemed'); }
  await page.waitForFunction(() => document.documentElement.dataset.shell === 'portal', null, { timeout: 60000 });
  if (await page.getByRole('button', { name: 'No thanks', exact: true }).isVisible()) await page.getByRole('button', { name: 'No thanks', exact: true }).click();
  // Unified packages deliberately require an explicit Desktop opt-in. Use the
  // same package switch an operator uses, retaining its backend admission.
  await page.evaluate(() => { window.location.hash = '#/capabilities?tab=plugins'; });
  console.log('Opened native Plugins route');
  await page.getByPlaceholder('Search plugins', { exact: true }).fill('workspace');
  const packageSwitch = page.getByRole('switch', { name: /^Workspace$/i });
  await expect(packageSwitch).toBeVisible({ timeout: 60000 });
  if (await packageSwitch.getAttribute('aria-checked') !== 'true') await packageSwitch.click();
  await expect(packageSwitch).toHaveAttribute('aria-checked', 'true', { timeout: 60000 });
  pass('The actual package switch enables Workspace through admitted backend/Desktop activation');
  const workspaceNav = page.locator('[data-slot="rail-plugins"]').getByRole('button', { name: 'Workspace', exact: true });
  await expect(workspaceNav).toBeVisible({ timeout: 60000 });
  await workspaceNav.click();
  const ws = targetPage => targetPage.locator('.ws-root').last();
  const openWorkspace = async targetPage => {
    // Wait for the actual current shell's navigation. Reading data-shell
    // before boot completes would misclassify an uninitialised portal shell.
    const area = targetPage.locator('[data-slot="rail-plugins"], [data-tour="sessions-sidebar"]');
    await area.getByRole('button', { name: 'Workspace', exact: true }).first().click({ timeout: 60000 });
    await expect(ws(targetPage)).toBeVisible({ timeout: 60000 });
    (report.navigation ??= []).push({ url: sanitise(targetPage.url()), time: new Date().toISOString() });
  };
  await expect(ws(page)).toBeVisible({ timeout: 60000 });
  await expect(ws(page).getByRole('button', { name: 'New page', exact: true }).first()).toBeEnabled({ timeout: 60000 });
  await capture(page, 'redesign-workspace-home');
  pass('Actual disk loader and SDK register Workspace in the redesigned shell');
  report.buttonStyles = await page.evaluate(() => [...document.querySelectorAll('.ws-topbar button,[data-slot="rail-core"] button')].slice(0, 10).map(button => {
    const style = getComputedStyle(button);
    return { text: button.textContent, className: button.className, slot: button.getAttribute('data-slot'), variant: button.getAttribute('data-variant'), display: style.display, border: style.border, background: style.backgroundColor, padding: style.padding, font: style.font };
  }));
  await writeFile(path.join(out, 'logs/initial-dom.txt'), await page.locator('body').innerText());
  if (values['chrome-only']) {
    assert.ok(values.electron, 'Native caption qualification requires --electron');
    await qualifyNativeChrome(page, ws, 'wide');
    await page.setViewportSize({ width: 520, height: 800 });
    await qualifyNativeChrome(page, ws, 'narrow');
    auditErrors();
  } else if (!values['bootstrap-only']) {
    const origin = new URL(page.url()).origin;
    const state = async (profile = 'default', targetPage = page) => {
      // Read through the actual host bridge so Webapp admission and native IPC
      // retain their own tokens. All mutation under test still uses the UI.
      const body = await targetPage.evaluate(profile => window.hermesDesktop.api({ path: '/api/plugins/workspace/state', profile }), profile);
      return body.state ?? body;
    };
    const initialDefault = await state();
    if (values['backup-only']) {
      assert.ok(resumedOut, 'Focused backup requires an existing synthetic acceptance fixture');
      assert.ok(initialDefault.items.some(item => item.title === 'V1 typed database'));
      if (values.electron) await qualifyNativeChrome(page, ws, 'wide');
      await backupWorkspace(page, electronApp, ws);
      if (values.electron) {
        await page.setViewportSize({ width: 520, height: 800 });
        await qualifyNativeChrome(page, ws, 'narrow');
      }
      auditErrors();
    } else {
    assert.equal(initialDefault.items.length, 0);
    const createPage = async (targetPage, title) => {
      await ws(targetPage).getByRole('button', { name: 'New page', exact: true }).first().click();
      const dialog = targetPage.getByRole('dialog', { name: 'New page', exact: true });
      await dialog.getByRole('textbox', { name: 'Page title', exact: true }).fill(title);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(ws(targetPage).getByRole('textbox', { name: 'Page title', exact: true })).toHaveValue(title);
      const editor = ws(targetPage).getByRole('textbox', { name: 'Page content', exact: true });
      await editor.fill('Before scoped edit.');
      await ws(targetPage).getByRole('textbox', { name: 'Page title', exact: true }).focus();
      return editor;
    };
    const anchorComment = async (targetPage, editor, text) => {
      await editor.focus(); await editor.press('Control+Home'); await editor.press('Control+Shift+End');
      await targetPage.getByRole('button', { name: 'Add comment on selection', exact: true }).click();
      await targetPage.getByRole('textbox', { name: 'New comment', exact: true }).fill(text);
      await targetPage.getByRole('button', { name: 'Add comment', exact: true }).click();
      await expect(ws(targetPage).getByRole('checkbox', { name: `Resolve: ${text}`, exact: true })).toBeVisible();
    };
    const address = async (targetPage, profile = 'default') => {
      const previousRuns = new Set((await state(profile, targetPage)).runs.map(run => run.id));
      await ws(targetPage).getByRole('button', { name: /^Address comments \(/ }).click();
      const review = targetPage.getByRole('dialog', { name: 'Review edits for this run', exact: true });
      // Current-only work starts directly. A related-scope review appears only
      // when other editable items are available; its choices remain unchecked.
      let route;
      await expect.poll(async () => {
        if (await review.isVisible()) return route = 'review';
        if ((await state(profile, targetPage)).runs.some(run => !previousRuns.has(run.id))) return route = 'direct';
        return '';
      }, { timeout: 60000 }).not.toBe('');
      if (route === 'review') {
        for (const checkbox of await review.getByRole('checkbox').all()) assert.equal(await checkbox.isChecked(), false);
        await review.getByRole('button', { name: 'Address current page', exact: true }).click();
        await expect(review).toBeHidden();
      }
      (report.addressRoutes ??= []).push({ profile, route });
    };
    const title = 'V1 default scoped page';
    const editor = await createPage(page, title);
    await expect.poll(async () => (await state()).items.find(item => item.title === title)?.content).toContain('Before scoped edit.');
    await anchorComment(page, editor, 'Replace Before with After in the selected passage.');
    const beforeAddress = await state();
    const documentItem = beforeAddress.items.find(item => item.title === title);
    const feedback = beforeAddress.comments.find(comment => comment.item_id === documentItem.id);
    assert.ok(feedback.anchor?.quote.includes('Before scoped edit.'), 'The stored comment has the actual selected passage');
    await address(page);
    await expect.poll(async () => (await state()).runs.find(run => run.item_id === documentItem.id)?.status, { timeout: 90000 }).toBe('completed');
    const afterAddress = await state();
    const savedDocument = afterAddress.items.find(item => item.id === documentItem.id);
    const savedComment = afterAddress.comments.find(comment => comment.id === feedback.id);
    assert.ok(savedDocument.content.includes('After scoped edit.'));
    assert.ok(savedDocument.thread_id, 'Workspace persists an exact native stored conversation id');
    assert.equal(savedComment.resolved, false);
    assert.ok(savedComment.replies.some(reply => reply.author === 'agent' && reply.text.includes(feedback.text)));
    const providerRun = report.provider.find(record => record.runId === afterAddress.runs.find(run => run.item_id === documentItem.id).id);
    assert.ok(providerRun?.completed && providerRun.callNames.length, 'The actual gateway reached the local provider and executed the scoped edit tool');
    pass('Redesigned shell creates/saves a page and anchored comment; Address saves edits and a separate reply without resolving feedback', { itemId: documentItem.id, threadId: savedDocument.thread_id, runId: providerRun.runId });
    const waitForSavedUI = async target => {
      await expect(ws(target).getByRole('textbox', { name: 'Page content', exact: true })).toContainText('After scoped edit.', { timeout: 30000 });
      await expect(ws(target).getByRole('textbox', { name: 'Page content', exact: true })).toHaveAttribute('contenteditable', 'true', { timeout: 30000 });
      await expect(ws(target).getByText('1 reply', { exact: true })).toBeVisible({ timeout: 30000 });
      await expect(ws(target).getByText('Last run completed. Comments remain yours to resolve.', { exact: true })).toBeVisible({ timeout: 30000 });
    };
    await waitForSavedUI(page);
    await capture(page, 'redesign-address-saved');
    let stopItem;
    if (!values['profile-only']) {
    await page.reload();
    await openWorkspace(page);
    await ws(page).locator('.ws-folder-navigation').getByRole('button', { name: title, exact: true }).click();
    await expect(ws(page).getByRole('textbox', { name: 'Page content', exact: true })).toContainText('After scoped edit.');
    assert.equal((await state()).comments.find(comment => comment.id === feedback.id).resolved, false);
    pass('Full renderer reload and page reopen retain native saved content and independent unresolved feedback');
    const classicUrl = new URL(page.url()); classicUrl.searchParams.set('shell', 'classic'); classicUrl.hash = '';
    await page.goto(classicUrl.toString());
    await expect(page.locator('[data-tour="sessions-sidebar"]')).toBeVisible({ timeout: 60000 });
    await openWorkspace(page);
    await ws(page).locator('.ws-folder-navigation').getByRole('button', { name: title, exact: true }).click();
    await expect(ws(page).getByRole('textbox', { name: 'Page content', exact: true })).toContainText('After scoped edit.');
    await capture(page, 'classic-saved-page');
    pass('Classic shell loads the same disk plugin, data and saved native result');
    await page.setViewportSize({ width: 520, height: 800 });
    await expect(ws(page).getByRole('textbox', { name: 'Page content', exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await capture(page, 'classic-narrow-saved-page');
    pass('Narrow classic layout retains the editor and controls without page-level horizontal overflow');
    await page.setViewportSize({ width: 1440, height: 950 });
    await ws(page).getByRole('button', { name: 'Page actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Export and recovery', exact: true }).click();
    await page.getByRole('button', { name: 'Restore pre-run version', exact: true }).click();
    const restore = page.getByRole('dialog', { name: 'Restore pre-run version', exact: true });
    await restore.getByRole('button', { name: 'Restore pre-run version', exact: true }).click();
    await expect(restore).toBeHidden();
    await expect(ws(page).getByRole('textbox', { name: 'Page content', exact: true })).toContainText('Before scoped edit.');
    const restored = await state();
    assert.equal(restored.comments.find(comment => comment.id === feedback.id).resolved, false);
    assert.deepEqual(restored.comments.find(comment => comment.id === feedback.id).replies, savedComment.replies);
    pass('Restore pre-run version through the actual SDK recovery dialogue restores content and preserves comment replies and user resolution');
    await capture(page, 'classic-restored-page');
    await createPage(page, 'V1 Stop before effect');
    await ws(page).getByRole('button', { name: 'Page actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Add whole-page comment', exact: true }).click();
    await ws(page).getByRole('textbox', { name: 'New comment', exact: true }).fill('HOLD_FOR_STOP: wait before applying this request.');
    await ws(page).getByRole('button', { name: 'Add comment', exact: true }).click();
    await address(page);
    stopItem = (await state()).items.find(item => item.title === 'V1 Stop before effect');
    const stopRun = (await state()).runs.find(run => run.item_id === stopItem.id);
    await expect.poll(() => report.provider.some(record => record.runId === stopRun.id && record.gated && !record.completed && !record.aborted) && pendingGates.size > 0, { timeout: 60000 }).toBe(true);
    report.stop = { runId: stopRun.id, providerHeldBeforeStop: true, pendingGates: pendingGates.size };
    await ws(page).getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(async () => (await state()).runs.find(run => run.item_id === stopItem.id)?.status, { timeout: 30000 }).toBe('cancelled');
    const afterStop = await state(); assert.ok(afterStop.items.find(item => item.id === stopItem.id).content.includes('Before scoped edit.'));
    const stopComment = afterStop.comments.find(comment => comment.item_id === stopItem.id);
    assert.equal(stopComment.resolved, false);
    assert.equal(stopComment.replies.length, 1);
    assert.equal(stopComment.replies[0].text, 'Run stopped before this comment received an agent outcome. Accepted partial edits were retained.');
    report.stop.repliesAfterStop = stopComment.replies;
    await expect(ws(page).getByRole('textbox', { name: 'Page content', exact: true })).toHaveAttribute('contenteditable', 'true');
    for (const release of pendingGates) release();
    pass('Stop during the exact held provider stream revokes Workspace saves, retains original content, records a truthful cancellation outcome and unlocks editing');
    await capture(page, 'classic-stopped-run');
    await ws(page).getByRole('button', { name: 'Workspace menu', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New database', exact: true }).click();
    const databaseDialog = page.getByRole('dialog', { name: 'New database', exact: true });
    await databaseDialog.getByRole('textbox', { name: 'Database title', exact: true }).fill('V1 typed database');
    await databaseDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(databaseDialog).toBeHidden();
    const database = ws(page).locator('.ws-database');
    const property = async (name, type, formula) => {
      await database.getByRole('button', { name: 'New', exact: true }).click();
      await page.getByRole('button', { name: 'New property', exact: true }).click();
      const form = page.getByRole('form', { name: 'New property', exact: true });
      await form.getByRole('textbox', { name: 'Property name', exact: true }).fill(name);
      await form.getByRole('combobox', { name: 'Property type', exact: true }).click();
      await page.getByRole('option', { name: type, exact: true }).click();
      if (formula) await form.getByRole('textbox', { name: 'Formula expression', exact: true }).fill(formula);
      await form.getByRole('button', { name: 'Add property', exact: true }).click();
      await expect(form).toBeHidden();
    };
    await property('Hours', 'Number');
    await property('Double hours', 'Formula', 'col("Hours") * 2');
    await database.getByRole('button', { name: 'New record', exact: true }).click();
    await database.getByRole('textbox', { name: 'New record title', exact: true }).fill('Synthetic record');
    await database.getByRole('button', { name: 'Create record', exact: true }).click();
    await database.getByRole('spinbutton', { name: 'Hours', exact: true }).fill('7');
    await database.getByRole('button', { name: 'Synthetic record', exact: true }).focus();
    await expect(database.locator('output[aria-label="Double hours"]')).toHaveText('14');
    const typedState = await state();
    const typedDb = typedState.items.find(item => item.title === 'V1 typed database');
    const typedRecord = typedState.items.find(item => item.database_id === typedDb.id);
    const hoursColumn = typedDb.columns.find(column => column.name === 'Hours');
    const formulaColumn = typedDb.columns.find(column => column.name === 'Double hours');
    assert.equal(typedRecord.properties[hoursColumn.id], 7); assert.equal(typedRecord.properties[formulaColumn.id], 14);
    pass('Actual v1 SDK property menus create a typed database, record and numeric formula with persisted values');
    await capture(page, 'classic-typed-database');
    await page.reload();
    await openWorkspace(page);
    await ws(page).locator('.ws-folder-navigation').getByRole('button', { name: 'V1 typed database', exact: true }).click();
    await expect(ws(page).locator('.ws-database').getByRole('spinbutton', { name: 'Hours', exact: true })).toHaveValue('7');
    await expect(ws(page).locator('output[aria-label="Double hours"]')).toHaveText('14');
    pass('Database reopen after a full renderer reload retains the numeric input and derived formula');
    await backupWorkspace(page, electronApp, ws);
    }
    if (!values['skip-profile']) {
    const beforeBeta = await state();
    const betaLaunch = await cli(['-p', 'beta', 'webapp', '--no-open', '--skip-build'], 'beta-webapp-launch');
    assert.equal(betaLaunch.code, 0, sanitise(betaLaunch.stdout + betaLaunch.stderr));
    const betaLink = /^\s+(http:\/\/127\.0\.0\.1:\d+\/webapp\/launch#\S+)$/m.exec(betaLaunch.stdout)?.[1]; assert.ok(betaLink);
    const betaContext = values.electron ? null : await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
    const betaPage = values.electron ? page : await betaContext.newPage(); betaPage.setDefaultTimeout(15000);
    if (!values.electron) observePage(betaPage);
    console.log('Beginning actual alternate-profile UI journey');
    if (values.electron) {
      // The public native bridge's documented profile action re-homes the
      // actual backend and reloads its renderer. No store or SDK state is mocked.
      report.nativeProfileAction = 'hermesDesktop.profile.set(beta), native primary backend re-home and renderer reload';
      await Promise.all([page.waitForEvent('domcontentloaded', { timeout: 60000 }), page.evaluate(() => window.hermesDesktop.profile.set('beta')).catch(error => { if (!/Execution context was destroyed/.test(String(error))) throw error; })]);
      await page.waitForFunction(() => document.documentElement.dataset.shell === 'portal', null, { timeout: 60000 });
    } else {
      await betaPage.goto(betaLink);
      await betaPage.waitForFunction(() => document.documentElement.dataset.shell === 'portal', null, { timeout: 60000 });
    }
    await betaPage.evaluate(() => { window.location.hash = '#/capabilities?tab=plugins'; });
    await betaPage.getByPlaceholder('Search plugins', { exact: true }).fill('workspace');
    const betaSwitch = betaPage.getByRole('switch', { name: /^Workspace$/i });
    await expect(betaSwitch).toBeVisible({ timeout: 60000 });
    if (await betaSwitch.getAttribute('aria-checked') !== 'true') await betaSwitch.click();
    await expect(betaSwitch).toHaveAttribute('aria-checked', 'true', { timeout: 60000 });
    await writeFile(path.join(out, 'logs/beta-enabled-dom.txt'), await betaPage.locator('body').innerText());
    await openWorkspace(betaPage);
    await expect(betaPage.locator('.ws-source:visible')).toHaveText('beta', { timeout: 60000 });
    const initialBeta = await state('beta', betaPage);
    assert.notEqual(initialBeta.scope_id, beforeBeta.scope_id); assert.equal(initialBeta.items.length, 0);
    const betaEditor = await createPage(betaPage, 'V1 beta scoped page');
    await anchorComment(betaPage, betaEditor, 'Apply the scoped change in beta only.');
    await address(betaPage, 'beta');
    await expect.poll(async () => (await state('beta', betaPage)).runs[0]?.status, { timeout: 90000 }).toBe('completed');
    const betaResult = await state('beta', betaPage);
    assert.ok(betaResult.items[0].content.includes('After scoped edit.'));
    assert.notEqual(betaResult.items[0].thread_id, savedDocument.thread_id);
    assert.deepEqual(await state(), beforeBeta, 'The beta workflow must not mutate default Workspace data');
    const denied = await betaPage.evaluate(async expectedScope => {
      try { return { accepted: true, value: await window.hermesDesktop.api({ path: '/api/plugins/workspace/command', profile: 'beta', method: 'POST', body: { op: 'rename_item', expected_scope: expectedScope, payload: { item_id: 'synthetic-cross-profile-denial', title: 'MUST NOT SAVE' } } }) }; }
      catch (error) { return { accepted: false, message: String(error) }; }
    }, beforeBeta.scope_id);
    assert.equal(denied.accepted, false, 'A default-profile scope is denied by the actual beta backend');
    assert.deepEqual(await state('beta', betaPage), betaResult);
    report.profileDenial = denied;
    pass('An alternate profile has distinct data/scope/native conversation and saves independently without changing default data', { betaScope: betaResult.scope_id, defaultScope: beforeBeta.scope_id, betaThread: betaResult.items[0].thread_id });
    await waitForSavedUI(betaPage);
    await capture(betaPage, values.electron && !values['profile-only'] ? 'classic-beta-address-saved' : 'redesign-beta-address-saved');
    await betaContext?.close();
    }
    const finalState = await state();
    if (stopItem) {
      assert.ok(finalState.items.find(item => item.id === stopItem.id).content.includes('Before scoped edit.'));
      assert.deepEqual(finalState.comments.find(comment => comment.item_id === stopItem.id).replies, report.stop.repliesAfterStop);
      pass('Delayed provider completion cannot save after the stopped run has been revoked');
    }
    auditErrors();
    await writeFile(path.join(out, 'logs/default-final-state.json'), JSON.stringify(await state(), null, 2) + '\n');
    }
  } else report.result = 'PARTIAL: bootstrap only; user journeys unrun';
} catch (error) {
  report.result = 'FAIL';
  report.failure = sanitise(error.stack ?? error);
  if (page) { await page.screenshot({ path: path.join(out, 'screenshots/failure.png'), fullPage: true }).catch(() => {}); await writeFile(path.join(out, 'logs/failure-dom.txt'), await page.locator('body').innerText().catch(() => '')); }
  throw error;
} finally {
  for (const release of pendingGates) release();
  await browser?.close().catch(() => {});
  await electronApp?.close().catch(() => {});
  if (gatewayStarted) { const result = await cli(['gateway', 'stop'], 'gateway-stop', 30000).catch(error => ({ code: null, error: String(error) })); report.cleanup = { gatewayStopExit: result.code, error: result.error }; }
  providerServer.closeAllConnections(); await new Promise(resolve => providerServer.close(resolve));
  await save(); await chmod(path.join(out, 'report.json'), 0o600);
  await rm(shortTmp, { recursive: true, force: true });
  console.log(JSON.stringify({ out, cases: report.cases.length, failure: report.failure ?? null, cleanup: report.cleanup }));
}
