import { build } from 'vite';
import { mkdirSync, copyFileSync, cpSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const distDir = resolve(root, 'dist');

async function runBuild() {
  const start = performance.now();
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  // 1. Build standalone DSP Web Worker first so content.js can instantiate it via zero-fetch Blob Worker
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: 'esbuild',
      target: 'chrome120',
      lib: {
        entry: resolve(root, 'src/worker/dsp.worker.ts'),
        name: 'LabelQADspWorker',
        formats: ['iife'],
        fileName: () => 'dsp.worker.js',
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });

  const workerPath = resolve(distDir, 'dsp.worker.js');
  execFileSync(process.execPath, ['--check', workerPath], { stdio: 'inherit' });
  const workerCode = readFileSync(workerPath, 'utf8');
  const workerB64 = Buffer.from(workerCode, 'utf8').toString('base64');
  // Remove standalone dsp.worker.js from dist/ now that it is safely embedded into content.js
  rmSync(workerPath, { force: true });

  // 2. Build MAIN-world page-hook.js (zero dependencies, ultra-thin IIFE)
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: 'esbuild',
      target: 'chrome120',
      lib: {
        entry: resolve(root, 'src/adapters/page-hook.ts'),
        name: 'LabelQAPageHook',
        formats: ['iife'],
        fileName: () => 'page-hook.js',
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });

  // 3. Build ISOLATED-world content.js (injects base64-encoded worker source once via IIFE intro
  //    to avoid Vite define/esbuild hoisting "use strict" out of embedded JS strings)
  const workerIntro = `const __DSP_WORKER_CODE__ = new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(workerB64)}), (c) => c.charCodeAt(0)));`;
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: 'esbuild',
      target: 'chrome120',
      lib: {
        entry: resolve(root, 'src/content.ts'),
        name: 'LabelQAContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          intro: workerIntro,
        },
      },
    },
  });

  // 4. Build MV3 background service worker (ESM)
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: 'esbuild',
      target: 'chrome120',
      lib: {
        entry: resolve(root, 'src/background.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });

  // 5. Build Side Panel script (IIFE) + copy HTML/CSS
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      minify: 'esbuild',
      target: 'chrome120',
      lib: {
        entry: resolve(root, 'src/ui/sidepanel/sidepanel.ts'),
        name: 'LabelQASidePanel',
        formats: ['iife'],
        fileName: () => 'sidepanel.js',
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });

  copyFileSync(resolve(root, 'src/ui/sidepanel/sidepanel.html'), resolve(distDir, 'sidepanel.html'));
  copyFileSync(resolve(root, 'src/ui/sidepanel/sidepanel.css'), resolve(distDir, 'sidepanel.css'));

  // 6. Copy manifest & icons from public/
  copyFileSync(resolve(root, 'public/manifest.json'), resolve(distDir, 'manifest.json'));
  const iconsSrc = resolve(root, 'public/icons');
  if (existsSync(iconsSrc)) {
    cpSync(iconsSrc, resolve(distDir, 'icons'), { recursive: true });
  }

  // 7. Syntax verification gate for all emitted JS artifacts
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  }
  walk(distDir);
  files.sort();

  for (const f of files) {
    if (f.endsWith('.js')) {
      execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
    }
  }

  // 8. Report bundle & gzip sizes

  let totalRaw = 0;
  let totalGzip = 0;
  console.log('\nLabelQA Build Artifacts (dist/):');
  for (const f of files) {
    const buf = readFileSync(f);
    const gz = gzipSync(buf, { level: 9 }).length;
    totalRaw += buf.length;
    totalGzip += gz;
    console.log(
      `  ${relative(distDir, f).padEnd(26)} ${String((buf.length / 1024).toFixed(2)).padStart(7)} KB  (gzip: ${(gz / 1024).toFixed(2).padStart(6)} KB)`
    );
  }
  console.log(
    `  ${'TOTAL'.padEnd(26)} ${String((totalRaw / 1024).toFixed(2)).padStart(7)} KB  (gzip: ${(totalGzip / 1024).toFixed(2).padStart(6)} KB)`
  );
  console.log(`Built in ${(performance.now() - start).toFixed(0)}ms\n`);

  // Write machine-readable manifest report if requested
  if (process.env.LABELQA_SIZE_REPORT) {
    writeFileSync(
      process.env.LABELQA_SIZE_REPORT,
      JSON.stringify({ totalRaw, totalGzip, files: files.map((f) => relative(distDir, f)) }, null, 2)
    );
  }
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
