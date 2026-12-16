import { test, expect, chromium, type BrowserContext, type Worker } from '@playwright/test';
import http from 'node:http';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseCsv, parseJsonl } from '../../src/core/exporter';

const ROOT_DIR = resolve(import.meta.dirname, '..', '..');
const DIST_DIR = resolve(ROOT_DIR, 'dist');
const FIXTURES_DIR = resolve(ROOT_DIR, 'fixtures');
const SCREENSHOT_DIR = process.env.LABELQA_SCREENSHOT_DIR || '';

function resolveChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const bundled = chromium.executablePath();
  if (bundled && existsSync(bundled)) {
    return bundled;
  }
  const rodBase = join(homedir(), '.cache', 'rod', 'browser');
  if (existsSync(rodBase)) {
    for (const entry of readdirSync(rodBase)) {
      const candidate = join(rodBase, entry, 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

function startFixtureServer(): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolvePromise, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      let filePath = '';
      let contentType = 'application/octet-stream';

      if (urlPath === '/mock-label-studio.html') {
        filePath = join(FIXTURES_DIR, 'mock-label-studio.html');
        contentType = 'text/html; charset=utf-8';
      } else if (urlPath === '/mock-generic-platform.html') {
        filePath = join(FIXTURES_DIR, 'mock-generic-platform.html');
        contentType = 'text/html; charset=utf-8';
      } else if (urlPath.startsWith('/audio/') && urlPath.endsWith('.wav')) {
        const name = urlPath.slice('/audio/'.length);
        if (/^[a-z0-9_-]+\.wav$/i.test(name)) {
          filePath = join(FIXTURES_DIR, 'audio', name);
          contentType = 'audio/wav';
        }
      }

      if (!filePath || !existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      const data = readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local fixture server'));
        return;
      }
      resolvePromise({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

/**
 * Creates a temporary test-harness copy of dist/ adding loopback-only host_permissions
 * (127.0.0.1) so headless Playwright can invoke chrome.scripting.executeScript via background.js
 * without a manual OS toolbar click. Production dist/manifest.json is never modified and is
 * independently audited in Test 1.
 */
function createLoopbackHarnessExtension(): string {
  const harnessDir = mkdtempSync(join(tmpdir(), 'labelqa-e2e-ext-'));
  cpSync(DIST_DIR, harnessDir, { recursive: true });
  const manifestPath = join(harnessDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return harnessDir;
}

async function launchExtensionContext(extDir: string): Promise<{
  context: BrowserContext;
  userDataDir: string;
  serviceWorker: Worker;
  extensionId: string;
}> {
  const userDataDir = mkdtempSync(join(tmpdir(), 'labelqa-e2e-profile-'));
  const executablePath = resolveChromiumExecutable();
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath,
    headless: true,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    args: [
      '--headless=new',
      '--no-sandbox',
      '--autoplay-policy=no-user-gesture-required',
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
    ],
  });

  let serviceWorker = context.serviceWorkers()[0];
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  }
  const extensionId = new URL(serviceWorker.url()).host;
  return { context, userDataDir, serviceWorker, extensionId };
}

async function activateExtensionOnUrl(serviceWorker: Worker, urlPrefix: string): Promise<number> {
  const result = await serviceWorker.evaluate(async (prefix) => {
    const tabs = await chrome.tabs.query({});
    const target = tabs.find((t) => typeof t.url === 'string' && t.url.startsWith(prefix));
    if (!target || typeof target.id !== 'number') {
      throw new Error(`No tab matching ${prefix}`);
    }
    const tabId = target.id;

    // Mirror background.ts idempotent activation path: PING -> MAIN page-hook -> ISOLATED content
    let alreadyAlive = false;
    try {
      const resp = (await chrome.tabs.sendMessage(tabId, { type: 'PING' })) as
        | { alive?: boolean }
        | undefined;
      alreadyAlive = resp?.alive === true;
    } catch {
      alreadyAlive = false;
    }

    if (!alreadyAlive) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['page-hook.js'],
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        files: ['content.js'],
      });
    }
    return tabId;
  }, urlPrefix);
  return result;
}

function walkJsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkJsFiles(full));
    else if (full.endsWith('.js')) out.push(full);
  }
  return out;
}

test.describe('LabelQA MV3 Extension E2E Verification', () => {
  test('1. dist/manifest.json minimal permissions, zero-upload audit (I4) & unmodified dist load', async () => {
    expect(existsSync(DIST_DIR)).toBe(true);
    const manifestRaw = readFileSync(join(DIST_DIR, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as {
      manifest_version: number;
      permissions?: string[];
      host_permissions?: string[];
      content_security_policy?: { extension_pages?: string };
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.host_permissions ?? []).toEqual([]);
    const perms = manifest.permissions ?? [];
    expect(perms).toContain('activeTab');
    expect(perms).toContain('storage');
    expect(perms).toContain('sidePanel');
    expect(perms).toContain('scripting');
    expect(perms).not.toContain('<all_urls>');
    expect(perms).not.toContain('http://*/*');
    expect(perms).not.toContain('https://*/*');
    expect(perms).not.toContain('webRequest');
    expect(perms).not.toContain('cookies');
    expect(manifest.content_security_policy?.extension_pages ?? '').toContain("connect-src 'none'");

    // I4: Static scan across all dist/*.js for prohibited outbound network primitives
    const jsFiles = walkJsFiles(DIST_DIR);
    expect(jsFiles.length).toBeGreaterThanOrEqual(4);
    for (const file of jsFiles) {
      const code = readFileSync(file, 'utf8');
      expect(code, `Prohibited XMLHttpRequest in ${file}`).not.toMatch(/\bXMLHttpRequest\b/);
      expect(code, `Prohibited sendBeacon in ${file}`).not.toMatch(/\bsendBeacon\b/);
      expect(code, `Prohibited WebSocket in ${file}`).not.toMatch(/\bnew\s+WebSocket\b/);
      expect(code, `Prohibited external fetch in ${file}`).not.toMatch(/fetch\s*\(\s*['"`]https?:\/\//);
    }

    // Smoke-load the exact unmodified dist/ in Chromium and verify service worker + sidepanel render cleanly
    const { context, userDataDir, extensionId } = await launchExtensionContext(DIST_DIR);
    try {
      const panel = await context.newPage();
      const errors: string[] = [];
      panel.on('pageerror', (e) => errors.push(e.message));
      await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await expect(panel.locator('.brand-title')).toHaveText('LabelQA');
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  test('2. Full E2E: Mock Label Studio, Shortcuts, Mock Generic Binding, Side Panel & Lossless CSV/JSONL Export', async () => {
    const { server, baseUrl } = await startFixtureServer();
    const harnessExtDir = createLoopbackHarnessExtension();
    const { context, userDataDir, serviceWorker, extensionId } =
      await launchExtensionContext(harnessExtDir);

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    try {
      // --- PART A: Mock Label Studio (3-task SPA, I1, I2, I3, I6, shortcuts) ---
      const lsPage = await context.newPage();
      lsPage.on('pageerror', (err) => pageErrors.push(err.message));
      lsPage.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      const lsUrl = `${baseUrl}/mock-label-studio.html`;
      await lsPage.goto(lsUrl, { waitUntil: 'networkidle' });
      await expect(lsPage.locator('#lsf-decode-status')).toContainText('Decoded', { timeout: 10000 });

      // Activate LabelQA on mock Label Studio tab
      const lsTabId = await activateExtensionOnUrl(serviceWorker, lsUrl);

      const overlayHost = lsPage.locator('#labelqa-overlay-root');
      await expect(overlayHost).toHaveCount(1, { timeout: 10000 });

      // Verify Closed Shadow DOM (page JS cannot read shadowRoot)
      const shadowExposed = await lsPage.evaluate(
        () => document.getElementById('labelqa-overlay-root')?.shadowRoot !== null
      );
      expect(shadowExposed).toBe(false);

      // I6: Idempotency check — re-activate via PING path AND force re-execute both scripts
      await activateExtensionOnUrl(serviceWorker, lsUrl);
      await serviceWorker.evaluate(async (tabId) => {
        await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['page-hook.js'] });
        await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', files: ['content.js'] });
      }, lsTabId);
      await lsPage.waitForTimeout(300);
      await expect(overlayHost).toHaveCount(1);

      // Re-trigger Task 1 decode cleanly through page-hook after injection so PCM flows via AudioContext.decodeAudioData
      await lsPage.click('[data-testid="switch-task-1"]');
      await expect(overlayHost).toHaveAttribute('data-severity', 'ok', { timeout: 10000 });
      await expect(overlayHost).toHaveAttribute('data-task-id', /1001/);

      // I2: Host audio playback must remain completely unblocked
      await lsPage.click('[data-testid="lsf-play-btn"]');
      await lsPage.waitForTimeout(300);
      const playbackDiag = await lsPage.evaluate(() => {
        const audio = document.getElementById('lsf-audio-el') as HTMLAudioElement;
        const st = (window as unknown as { __mockLS: { playCount: number; errors: string[] } }).__mockLS;
        return { playCount: st.playCount, errors: st.errors, paused: audio.paused };
      });
      expect(playbackDiag.playCount).toBeGreaterThanOrEqual(1);
      expect(playbackDiag.errors).toEqual([]);
      // Pause playback before switching tasks
      if (!playbackDiag.paused) {
        await lsPage.click('[data-testid="lsf-play-btn"]');
      }

      // I1: Verify Task 1 transcript untouched
      const task1Original = '您好，今天天气非常晴朗，适合出门散步。';
      expect(await lsPage.locator('#lsf-transcript').inputValue()).toBe(task1Original);

      // Task 2: Excessive silence + missing transcript -> Red/Warn (error)
      await lsPage.click('[data-testid="switch-task-2"]');
      await expect(overlayHost).toHaveAttribute('data-task-id', /1002/, { timeout: 10000 });
      await expect(overlayHost).toHaveAttribute('data-severity', /^(error|warn)$/, { timeout: 10000 });
      await expect(overlayHost).toHaveAttribute('data-issues', /excessive_silence/);
      await expect(overlayHost).toHaveAttribute('data-issues', /empty_transcript/);
      expect(await lsPage.locator('#lsf-transcript').inputValue()).toBe('');

      // Task 3: Clipped audio + dirty '|' char (also contains quotes & commas for I5 export check)
      const task3Original = '请问订单编号 2026 | 客户反馈"音频爆音",需要重新质检';
      await lsPage.click('[data-testid="switch-task-3"]');
      await expect(overlayHost).toHaveAttribute('data-task-id', /1003/, { timeout: 10000 });
      await expect(overlayHost).toHaveAttribute('data-severity', 'error', { timeout: 10000 });
      await expect(overlayHost).toHaveAttribute('data-issues', /clipping/);
      await expect(overlayHost).toHaveAttribute('data-issues', /dirty_pipe_separator/);
      // I1: Read-only guarantee — dirty transcript is NEVER mutated
      expect(await lsPage.locator('#lsf-transcript').inputValue()).toBe(task3Original);

      // Wait briefly so debounced QA_REPORT for Task 3 lands in background IndexedDB
      await lsPage.waitForTimeout(500);

      // Capture Screenshot 1: Mock Label Studio with LabelQA overlay showing real clipped+dirty diagnostics
      if (SCREENSHOT_DIR) {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await lsPage.screenshot({
          path: join(SCREENSHOT_DIR, 'mock-label-studio-overlay.png'),
          fullPage: false,
        });
      }

      // Verify shortcuts on Mock Label Studio:
      // 1) Speed shortcut (Alt+3 -> 1.5x, Alt+ArrowUp -> 2.0x)
      await lsPage.locator('body').click({ position: { x: 20, y: 20 } });
      await lsPage.keyboard.press('Alt+Digit3');
      await expect(overlayHost).toHaveAttribute('data-rate', '1.50', { timeout: 5000 });
      const rate15 = await lsPage.evaluate(
        () => (document.getElementById('lsf-audio-el') as HTMLAudioElement).playbackRate
      );
      expect(rate15).toBeCloseTo(1.5, 2);

      await lsPage.keyboard.press('Alt+ArrowUp');
      await expect(overlayHost).toHaveAttribute('data-rate', '2.00', { timeout: 5000 });

      // 2) A-B Loop shortcut (Alt+[ sets A, Alt+] sets B & enables, Alt+\ toggles off)
      await lsPage.evaluate(() => {
        const audio = document.getElementById('lsf-audio-el') as HTMLAudioElement;
        audio.currentTime = 0.4;
      });
      await lsPage.keyboard.press('Alt+BracketLeft');
      await expect(overlayHost).toHaveAttribute('data-ab', 'a', { timeout: 5000 });

      await lsPage.evaluate(() => {
        const audio = document.getElementById('lsf-audio-el') as HTMLAudioElement;
        audio.currentTime = 1.6;
      });
      await lsPage.keyboard.press('Alt+BracketRight');
      await expect(overlayHost).toHaveAttribute('data-ab', 'on', { timeout: 5000 });

      await lsPage.keyboard.press('Alt+Backslash');
      await expect(overlayHost).not.toHaveAttribute('data-ab', 'on', { timeout: 5000 });
      await expect(overlayHost).toHaveAttribute('data-toast', /A-B 已关闭|A-B OFF/, { timeout: 5000 });

      // 3) Copy reject reason shortcut (Alt+R)
      await lsPage.keyboard.press('Alt+KeyR');
      await expect(overlayHost).toHaveAttribute('data-last-copied', /削波|clipping/i, { timeout: 5000 });
      const copiedReason = await overlayHost.getAttribute('data-last-copied');
      expect(copiedReason).toContain('|');

      // --- PART B: Mock Generic Platform (Layer 1 Engine + 10s Click-to-Bind) ---
      const genericPage = await context.newPage();
      genericPage.on('pageerror', (err) => pageErrors.push(err.message));
      genericPage.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      const genericUrl = `${baseUrl}/mock-generic-platform.html`;
      await genericPage.goto(genericUrl, { waitUntil: 'networkidle' });
      await activateExtensionOnUrl(serviceWorker, genericUrl);

      const genericOverlay = genericPage.locator('#labelqa-overlay-root');
      await expect(genericOverlay).toHaveCount(1, { timeout: 10000 });
      await expect(genericOverlay).toHaveAttribute('data-severity', 'ok', { timeout: 10000 });

      // Switch native <audio> to clipped sample and verify Layer 1 generic engine detects clipping + dirty '|'
      await genericPage.click('[data-sample="clipped"]');
      await expect(genericOverlay).toHaveAttribute('data-severity', 'error', { timeout: 10000 });
      await expect(genericOverlay).toHaveAttribute('data-issues', /clipping/);
      await expect(genericOverlay).toHaveAttribute('data-issues', /dirty_pipe_separator/);

      // Trigger 10s click-to-bind for 'reject' action and click custom platform button
      await genericPage.evaluate(() => {
        document.getElementById('labelqa-overlay-root')?.dispatchEvent(
          new CustomEvent('labelqa:command', {
            detail: { action: 'start-bind', bindAction: 'reject' },
          })
        );
      });
      await expect(genericOverlay).toHaveAttribute('data-binding', 'reject', { timeout: 5000 });

      // Click the custom reject button to bind it (should be intercepted by picker, not firing host click)
      await genericPage.click('#custom-reject-btn');
      await expect(genericOverlay).toHaveAttribute('data-binding', 'idle', { timeout: 5000 });

      // Now trigger the bound reject button via Alt+X shortcut and verify host received click!
      await genericPage.locator('body').click({ position: { x: 10, y: 10 } });
      await genericPage.keyboard.press('Alt+KeyX');
      await expect(genericPage.locator('#action-status')).toContainText('Last action: reject', {
        timeout: 5000,
      });

      // Wait briefly for debounced QA_REPORT persistence
      await genericPage.waitForTimeout(500);

      // --- PART C: Side Panel History, CSV & JSONL Lossless Export (I5) ---
      const sidepanel = await context.newPage();
      await sidepanel.setViewportSize({ width: 520, height: 860 });
      sidepanel.on('pageerror', (err) => pageErrors.push(err.message));
      sidepanel.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
        waitUntil: 'domcontentloaded',
      });

      // Switch to History tab
      await sidepanel.click('#tab-history');
      await expect(sidepanel.locator('#panel-history')).toHaveClass(/is-active/);

      // Verify reports persisted into IndexedDB and displayed
      await expect
        .poll(async () => Number((await sidepanel.locator('#stat-total').textContent()) || '0'), {
          timeout: 10000,
        })
        .toBeGreaterThanOrEqual(3);

      const expectedRowCount = Number((await sidepanel.locator('#stat-total').textContent()) || '0');
      const historyText = (await sidepanel.locator('#history-list').textContent()) || '';
      expect(historyText).toContain('1001');
      expect(historyText).toContain('1002');
      expect(historyText).toContain('1003');

      // Capture Screenshot 2: Side Panel QA history and export dashboard
      if (SCREENSHOT_DIR) {
        await sidepanel.screenshot({
          path: join(SCREENSHOT_DIR, 'sidepanel-history-export.png'),
          fullPage: false,
        });
      }

      // Export CSV and verify I5 (row conservation + UTF-8 no BOM + lossless special chars)
      const [csvDownload] = await Promise.all([
        sidepanel.waitForEvent('download'),
        sidepanel.click('#btn-export-csv'),
      ]);
      const csvPath = await csvDownload.path();
      expect(csvPath).toBeTruthy();
      const csvContent = readFileSync(csvPath!, 'utf8');
      expect(csvContent.startsWith('\uFEFF')).toBe(false);
      const csvRows = parseCsv(csvContent);
      expect(csvRows.length).toBe(expectedRowCount);
      const task3CsvRow = csvRows.find((r) => r.transcript === task3Original);
      expect(task3CsvRow, 'Task 3 special chars (|, ", ,) must round-trip losslessly in CSV').toBeTruthy();
      expect(task3CsvRow!.severity).toBe('error');

      // Export JSONL and verify I5 (row conservation + lossless special chars)
      const [jsonlDownload] = await Promise.all([
        sidepanel.waitForEvent('download'),
        sidepanel.click('#btn-export-jsonl'),
      ]);
      const jsonlPath = await jsonlDownload.path();
      expect(jsonlPath).toBeTruthy();
      const jsonlContent = readFileSync(jsonlPath!, 'utf8');
      const jsonlRows = parseJsonl(jsonlContent);
      expect(jsonlRows.length).toBe(expectedRowCount);
      const task3JsonlRow = jsonlRows.find((r) => r.transcript === task3Original);
      expect(task3JsonlRow, 'Task 3 special chars must round-trip losslessly in JSONL').toBeTruthy();
      expect(task3JsonlRow!.severity).toBe('error');

      // Zero uncaught page or console errors across the entire E2E flow
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await context.close();
      server.close();
      rmSync(userDataDir, { recursive: true, force: true });
      rmSync(harnessExtDir, { recursive: true, force: true });
    }
  });
});
