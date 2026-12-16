function escapeCssValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeCssIdent(ident: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(ident);
  }
  let out = '';
  for (let i = 0; i < ident.length; i++) {
    const ch = ident[i];
    const code = ident.charCodeAt(i);
    if (i === 0 && code >= 0x30 && code <= 0x39) {
      out += `\\3${ch} `;
    } else if (i === 1 && ident[0] === '-' && code >= 0x30 && code <= 0x39) {
      out += `\\3${ch} `;
    } else if (/[^a-zA-Z0-9_-]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function isLikelyDynamicId(id: string): boolean {
  // Reject UUID-like, pure numeric, React useId (:r0:), or hash-heavy auto-generated IDs
  return (
    /^[0-9]+$/.test(id) ||
    /[0-9a-f]{8,}/i.test(id) ||
    /:\w+:/.test(id) ||
    /^(radix|mui|headlessui|rc|ant)-.*-\d+$/i.test(id)
  );
}

function isStableClassName(cls: string): boolean {
  if (cls.length < 2 || cls.length > 32) return false;
  if (/^[a-z]{1,2}[0-9a-f]{5,}$/i.test(cls)) return false;
  if (/^(css|sc|jsx|svelte)-[a-z0-9]{5,}$/i.test(cls)) return false;
  if (/active|hover|focus|selected|dragging/i.test(cls)) return false;
  return true;
}

/**
 * Generates a resilient CSS selector for a clicked DOM element.
 * Priority: data-testid > aria-label > stable #id > semantic role/name/class path.
 */
export function generateRobustSelector(el: Element, root: ParentNode = document): string {
  const tag = el.tagName.toLowerCase();

  // 1. data-testid / data-qa / data-action
  for (const attr of ['data-testid', 'data-qa', 'data-action']) {
    const val = el.getAttribute(attr);
    if (val && val.trim()) {
      const sel = `[${attr}="${escapeCssValue(val.trim())}"]`;
      if (isUnique(sel, root, el)) return sel;
    }
  }

  // 2. aria-label
  const aria = el.getAttribute('aria-label');
  if (aria && aria.trim()) {
    const sel = `${tag}[aria-label="${escapeCssValue(aria.trim())}"]`;
    if (isUnique(sel, root, el)) return sel;
  }

  // 3. Stable semantic id
  const id = el.getAttribute('id');
  if (id && id.trim() && !isLikelyDynamicId(id.trim())) {
    const sel = `#${escapeCssIdent(id.trim())}`;
    if (isUnique(sel, root, el)) return sel;
  }

  // 4. name or title attribute
  for (const attr of ['name', 'title']) {
    const val = el.getAttribute(attr);
    if (val && val.trim()) {
      const sel = `${tag}[${attr}="${escapeCssValue(val.trim())}"]`;
      if (isUnique(sel, root, el)) return sel;
    }
  }

  // 5. Semantic ancestor path (up to 5 levels)
  const segments: string[] = [];
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur.tagName.toLowerCase() !== 'html' && depth < 5) {
    const curTag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;

    const curTestId = cur.getAttribute('data-testid')?.trim();
    const curId = cur.getAttribute('id')?.trim();

    let seg: string;
    if (curTestId && depth > 0) {
      seg = `[data-testid="${escapeCssValue(curTestId)}"]`;
    } else if (curId && !isLikelyDynamicId(curId) && depth > 0) {
      seg = `#${escapeCssIdent(curId)}`;
    } else {
      // Pick up to 2 stable non-hash classes
      const classes = Array.from(cur.classList).filter(isStableClassName).slice(0, 2);
      seg = curTag;
      if (classes.length > 0) {
        seg += '.' + classes.map(escapeCssIdent).join('.');
      }
      if (parent) {
        const sameTagSiblings = Array.from(parent.children).filter(
          (child) => child.tagName === cur!.tagName
        );
        if (sameTagSiblings.length > 1) {
          const idx = sameTagSiblings.indexOf(cur) + 1;
          seg += `:nth-of-type(${idx})`;
        }
      }
    }

    segments.unshift(seg);
    const candidate = segments.join(' > ');
    if (isUnique(candidate, root, el)) return candidate;

    cur = parent;
    depth++;
  }

  return segments.join(' > ');
}

function isUnique(selector: string, root: ParentNode, target: Element): boolean {
  try {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === target;
  } catch {
    return false;
  }
}
