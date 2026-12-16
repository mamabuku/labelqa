import type { BindableAction } from '../core/types';
import { GenericAdapter } from './generic-adapter';

const LS_BUTTON_SELECTORS: Record<BindableAction, string> = {
  submit: 'button.lsf-submit-btn, [data-testid="submit-btn"], [aria-label*="Submit" i]',
  next: 'button.lsf-next-btn, [data-testid="next-btn"], [aria-label*="Next" i]',
  skip: 'button.lsf-skip-btn, [data-testid="skip-btn"], [aria-label*="Skip" i]',
  reject: 'button.lsf-reject-btn, [data-testid="reject-btn"], [aria-label*="Reject" i]',
};

/**
 * Layer 2 Thin Adapter for Label Studio (<40 lines).
 */
export class LabelStudioAdapter extends GenericAdapter {
  override readonly name = 'label-studio';

  static isMatch(doc: Document = document): boolean {
    return Boolean(doc.querySelector('.lsf-main-view, .lsf-wrapper, [class*="lsf-"]'));
  }

  override detectTaskId(): string {
    const el = document.querySelector<HTMLElement>(
      '.lsf-task-id, .lsf-topbar__task-id, [data-testid="task-id"], [data-task-id]'
    );
    const id = el?.getAttribute('data-task-id') || el?.textContent?.trim();
    return id ? id.slice(0, 64) : super.detectTaskId();
  }

  override findTranscriptElement(): HTMLElement | null {
    const el = document.querySelector<HTMLElement>(
      '.lsf-main-view textarea, .lsf-textarea textarea, .lsf-richtext [contenteditable="true"]'
    );
    return el ?? super.findTranscriptElement();
  }

  override findActionButton(action: BindableAction): HTMLElement | null {
    return document.querySelector<HTMLElement>(LS_BUTTON_SELECTORS[action]) ?? super.findActionButton(action);
  }
}
