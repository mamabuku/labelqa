import {
  DEFAULT_SETTINGS,
  DEFAULT_THRESHOLDS,
  type BindableAction,
  type DomainBindings,
  type ExtensionSettings,
  type QaReport,
} from './core/types';
import type {
  PingResponse,
  RuntimeMessage as CoreRuntimeMessage,
  RuntimeStateResponse,
} from './core/messages';
import { clearReports, listReports, saveReport } from './storage/idb';

const SETTINGS_STORAGE_KEY = 'labelqa_settings';
const BINDINGS_STORAGE_KEY = 'labelqa_domain_bindings';
const MAX_HISTORY_ITEMS = 500;

let latestReportCache: QaReport | null = null;
const injectingTabs = new Set<number>();

type IncomingRuntimeMessage =
  | CoreRuntimeMessage
  | { type: 'OPEN_SIDEPANEL'; tabId?: number }
  | { type: 'ACTIVATE_TAB'; tabId?: number };

function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (
      parsed.hostname === 'chrome.google.com' &&
      parsed.pathname.startsWith('/webstore')
    ) {
      return false;
    }
    if (parsed.hostname === 'chromewebstore.google.com') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function mergeDomainBindings(
  current: Record<string, DomainBindings>,
  patch?: Record<string, DomainBindings>
): Record<string, DomainBindings> {
  const next: Record<string, DomainBindings> = {};
  for (const [host, bindings] of Object.entries(current)) {
    next[host] = { ...bindings };
  }
  if (!patch) return next;

  const actions: BindableAction[] = ['submit', 'next', 'skip', 'reject'];
  for (const [host, incoming] of Object.entries(patch)) {
    if (!incoming || Object.keys(incoming).length === 0) {
      delete next[host];
      continue;
    }
    const merged: DomainBindings = { ...(next[host] ?? {}) };
    for (const action of actions) {
      if (action in incoming) {
        const val = incoming[action];
        if (typeof val === 'string' && val.trim().length > 0) {
          merged[action] = val.trim();
        } else {
          delete merged[action];
        }
      }
    }
    if (Object.keys(merged).length === 0) {
      delete next[host];
    } else {
      next[host] = merged;
    }
  }
  return next;
}

function mergeSettings(
  current: ExtensionSettings,
  patch?: Partial<ExtensionSettings>
): ExtensionSettings {
  if (!patch) {
    return {
      thresholds: { ...DEFAULT_THRESHOLDS, ...current.thresholds },
      locale: current.locale === 'en' ? 'en' : 'zh',
      enabledDomains: { ...current.enabledDomains },
      domainBindings: mergeDomainBindings(current.domainBindings),
    };
  }
  return {
    thresholds: {
      ...DEFAULT_THRESHOLDS,
      ...current.thresholds,
      ...(patch.thresholds ?? {}),
    },
    locale: patch.locale === 'en' ? 'en' : patch.locale === 'zh' ? 'zh' : current.locale,
    enabledDomains: {
      ...current.enabledDomains,
      ...(patch.enabledDomains ?? {}),
    },
    domainBindings: mergeDomainBindings(current.domainBindings, patch.domainBindings),
  };
}

async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const stored = await chrome.storage.local.get([SETTINGS_STORAGE_KEY, BINDINGS_STORAGE_KEY]);
    const raw = stored[SETTINGS_STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
    const fallbackBindings = stored[BINDINGS_STORAGE_KEY] as
      | Record<string, DomainBindings>
      | undefined;
    const merged = mergeSettings(DEFAULT_SETTINGS, raw);
    if (fallbackBindings && typeof fallbackBindings === 'object') {
      // Keep any bindings written directly by content/adapter before first UPDATE_SETTINGS
      for (const [host, bindings] of Object.entries(fallbackBindings)) {
        if (!merged.domainBindings[host] && bindings && Object.keys(bindings).length > 0) {
          merged.domainBindings[host] = { ...bindings };
        }
      }
    }
    return merged;
  } catch {
    return mergeSettings(DEFAULT_SETTINGS);
  }
}

async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const updated = mergeSettings(current, patch);
  await chrome.storage.local.set({
    [SETTINGS_STORAGE_KEY]: updated,
    [BINDINGS_STORAGE_KEY]: updated.domainBindings,
  });
  return updated;
}

async function pingTab(tabId: number): Promise<boolean> {
  try {
    const resp = (await chrome.tabs.sendMessage(tabId, { type: 'PING' })) as
      | Partial<PingResponse>
      | undefined;
    return resp?.alive === true;
  } catch {
    return false;
  }
}

/**
 * Idempotent two-stage injection (Invariant I6):
 * 1. Probe content script via PING; skip if already alive.
 * 2. Inject MAIN-world page-hook.js, then ISOLATED-world content.js.
 */
async function injectIntoTab(tabId: number, tabUrl?: string): Promise<boolean> {
  if (tabUrl && !isInjectableUrl(tabUrl)) {
    return false;
  }
  if (injectingTabs.has(tabId)) {
    return false;
  }

  injectingTabs.add(tabId);
  try {
    const alreadyAlive = await pingTab(tabId);
    if (alreadyAlive) {
      return true;
    }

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

    // Push current settings immediately after mount
    const settings = await loadSettings();
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'SETTINGS_UPDATED', settings });
    } catch {
      // Content script may still be initializing; it also pulls GET_STATE on startup.
    }
    return true;
  } catch {
    return false;
  } finally {
    injectingTabs.delete(tabId);
  }
}

async function broadcastSettings(settings: ExtensionSettings): Promise<void> {
  try {
    const activeTabs = await chrome.tabs.query({ active: true });
    await Promise.all(
      activeTabs
        .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
        .map((t) =>
          chrome.tabs
            .sendMessage(t.id, { type: 'SETTINGS_UPDATED', settings })
            .catch(() => undefined)
        )
    );
  } catch {
    // Ignore when no active tabs accept messages
  }
  chrome.runtime
    .sendMessage({ type: 'SETTINGS_UPDATED', settings })
    .catch(() => undefined);
}

// Keep toolbar click mapped to onClicked (never auto-hijacked by sidePanel)
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(() => undefined);
  }
});

// Toolbar icon click: idempotent injection with activeTab minimal permission
chrome.action.onClicked.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  void injectIntoTab(tab.id, tab.url);
});

// Auto-inject on navigation only for domains explicitly enabled AND granted host permission
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.url || !isInjectableUrl(tab.url)) {
    return;
  }
  void (async () => {
    try {
      const parsed = new URL(tab.url!);
      const settings = await loadSettings();
      if (settings.enabledDomains[parsed.hostname] !== true) {
        return;
      }
      const hasPermission = await chrome.permissions.contains({
        origins: [`${parsed.origin}/*`],
      });
      if (!hasPermission) {
        return;
      }
      await injectIntoTab(tabId, tab.url);
    } catch {
      // Never throw unhandled rejections in service worker
    }
  })();
});

async function handleMessage(
  msg: IncomingRuntimeMessage,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (msg.type) {
    case 'QA_REPORT': {
      const report = msg.report;
      if (!report || typeof report !== 'object') {
        return { ok: false, error: 'invalid_report' };
      }
      latestReportCache = report;
      await saveReport(report);
      // Broadcast to any open Side Panel views for real-time updates
      chrome.runtime
        .sendMessage({ type: 'QA_REPORT_UPDATED', report })
        .catch(() => undefined);
      return { ok: true };
    }

    case 'OPEN_SIDEPANEL': {
      const targetTabId = sender.tab?.id ?? ('tabId' in msg ? msg.tabId : undefined);
      if (!chrome.sidePanel?.open) {
        return { ok: false, error: 'sidepanel_unavailable' };
      }
      try {
        if (typeof targetTabId === 'number') {
          await chrome.sidePanel.open({ tabId: targetTabId });
          return { ok: true };
        }
        if (typeof sender.tab?.windowId === 'number') {
          await chrome.sidePanel.open({ windowId: sender.tab.windowId });
          return { ok: true };
        }
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (typeof activeTab?.id === 'number') {
          await chrome.sidePanel.open({ tabId: activeTab.id });
          return { ok: true };
        }
        return { ok: false, error: 'no_target_tab' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    case 'GET_STATE': {
      const [rawHistory, settings] = await Promise.all([
        listReports(MAX_HISTORY_ITEMS),
        loadSettings(),
      ]);
      const history = [...rawHistory].sort((a, b) => b.timestamp - a.timestamp);
      const latestReport = latestReportCache ?? history[0] ?? null;
      const response: RuntimeStateResponse = { latestReport, history, settings };
      return response;
    }

    case 'CLEAR_HISTORY': {
      await clearReports();
      latestReportCache = null;
      chrome.runtime
        .sendMessage({ type: 'HISTORY_CLEARED' })
        .catch(() => undefined);
      return { ok: true };
    }

    case 'UPDATE_SETTINGS': {
      const updated = await saveSettings(msg.settings ?? {});
      await broadcastSettings(updated);
      return { ok: true, settings: updated };
    }

    case 'ACTIVATE_TAB': {
      let targetTabId = msg.tabId ?? sender.tab?.id;
      let targetUrl = sender.tab?.url;
      if (typeof targetTabId !== 'number') {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        targetTabId = activeTab?.id;
        targetUrl = activeTab?.url;
      }
      if (typeof targetTabId !== 'number') {
        return { ok: false, error: 'no_active_tab' };
      }
      const injected = await injectIntoTab(targetTabId, targetUrl);
      return { ok: injected };
    }

    case 'PING': {
      return { alive: true, role: 'background' };
    }

    default:
      return undefined;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || typeof (message as { type?: unknown }).type !== 'string') {
    return false;
  }
  const typed = message as IncomingRuntimeMessage;
  if (
    typed.type !== 'QA_REPORT' &&
    typed.type !== 'OPEN_SIDEPANEL' &&
    typed.type !== 'GET_STATE' &&
    typed.type !== 'CLEAR_HISTORY' &&
    typed.type !== 'UPDATE_SETTINGS' &&
    typed.type !== 'ACTIVATE_TAB' &&
    typed.type !== 'PING'
  ) {
    return false;
  }
  void handleMessage(typed, sender)
    .then((result) => sendResponse(result))
    .catch((err) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
    );
  return true;
});
