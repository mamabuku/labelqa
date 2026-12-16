import type { BindableAction } from '../core/types';

export const SPEED_STEPS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;
export const SPEED_PRESETS: Record<string, number> = {
  Digit1: 0.5,
  Digit2: 1.0,
  Digit3: 1.5,
  Digit4: 2.0,
  '1': 0.5,
  '2': 1.0,
  '3': 1.5,
  '4': 2.0,
};

export interface ShortcutHandlers {
  onStepSpeed: (delta: 1 | -1) => void;
  onSetSpeed: (rate: number) => void;
  onSeek: (deltaSec: number) => void;
  onSetPointA: () => void;
  onSetPointB: () => void;
  onToggleAbLoop: () => void;
  onCopyRejectReason: () => void;
  onTriggerAction: (action: BindableAction) => void;
  onStartBind?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'input' || tag === 'select') return true;
  return target.isContentEditable || target.getAttribute('contenteditable') === 'true';
}

/**
 * Unified efficiency shortcut controller.
 * - Never intercepts plain keys (especially while editing transcripts).
 * - Matches both e.code and e.key so Alt-combos work across macOS (Option key dead-chars),
 *   Windows, Linux, and Playwright synthetic key events.
 */
export class ShortcutManager {
  private handlers: ShortcutHandlers;
  private attached = false;

  constructor(handlers: ShortcutHandlers) {
    this.handlers = handlers;
  }

  attach(): void {
    if (this.attached) return;
    window.addEventListener('keydown', this.handleKeyDown, true);
    this.attached = true;
  }

  detach(): void {
    if (!this.attached) return;
    window.removeEventListener('keydown', this.handleKeyDown, true);
    this.attached = false;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.isComposing) return;

    // Never intercept plain keys; all LabelQA shortcuts require Alt (without Ctrl/Meta)
    if (!e.altKey || e.ctrlKey || e.metaKey) {
      return;
    }

    // Extra safety: ignore plain typing in editable fields if Shift+Alt could type symbols
    if (e.shiftKey && isEditableTarget(e.target)) {
      return;
    }

    const code = e.code || '';
    const key = (e.key || '').toLowerCase();

    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    // Speed step: Alt+Up / Alt+Down
    if (code === 'ArrowUp' || key === 'arrowup') {
      consume();
      this.handlers.onStepSpeed(1);
      return;
    }
    if (code === 'ArrowDown' || key === 'arrowdown') {
      consume();
      this.handlers.onStepSpeed(-1);
      return;
    }

    // Speed presets: Alt+1..4
    const preset = SPEED_PRESETS[code] ?? SPEED_PRESETS[key];
    if (preset !== undefined) {
      consume();
      this.handlers.onSetSpeed(preset);
      return;
    }

    // Seek ±2s: Alt+Left / Alt+Right
    if (code === 'ArrowLeft' || key === 'arrowleft') {
      consume();
      this.handlers.onSeek(-2);
      return;
    }
    if (code === 'ArrowRight' || key === 'arrowright') {
      consume();
      this.handlers.onSeek(2);
      return;
    }

    // A-B Loop: Alt+[ , Alt+] , Alt+\
    if (code === 'BracketLeft' || key === '[') {
      consume();
      this.handlers.onSetPointA();
      return;
    }
    if (code === 'BracketRight' || key === ']') {
      consume();
      this.handlers.onSetPointB();
      return;
    }
    if (code === 'Backslash' || key === '\\') {
      consume();
      this.handlers.onToggleAbLoop();
      return;
    }

    // Copy reject reason: Alt+R
    if (code === 'KeyR' || key === 'r') {
      consume();
      this.handlers.onCopyRejectReason();
      return;
    }

    // Bound platform actions: Alt+Enter (submit), Alt+N (next), Alt+S (skip), Alt+X (reject)
    if (code === 'Enter' || key === 'enter') {
      consume();
      this.handlers.onTriggerAction('submit');
      return;
    }
    if (code === 'KeyN' || key === 'n') {
      consume();
      this.handlers.onTriggerAction('next');
      return;
    }
    if (code === 'KeyS' || key === 's') {
      consume();
      this.handlers.onTriggerAction('skip');
      return;
    }
    if (code === 'KeyX' || key === 'x') {
      consume();
      this.handlers.onTriggerAction('reject');
      return;
    }
    if (code === 'KeyB' || key === 'b') {
      if (this.handlers.onStartBind) {
        consume();
        this.handlers.onStartBind();
      }
    }
  };
}
