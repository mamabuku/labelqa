import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { generateRobustSelector } from '../../src/core/selector-gen';

function makeDoc(html: string): Document {
  const win = new Window();
  win.document.body.innerHTML = html;
  return win.document as unknown as Document;
}

describe('selector-gen unit tests (click-to-bind resilient selectors)', () => {
  it('prioritizes data-testid > aria-label > stable #id > name/title', () => {
    const doc = makeDoc(`
      <div>
        <button id="submit-btn" data-testid="ls-submit" aria-label="Submit task" name="submit">Submit</button>
        <button id="next-btn" aria-label="Next task" name="next">Next</button>
        <button id="reject-btn" name="reject">Reject</button>
        <button name="skip-action">Skip</button>
      </div>
    `);

    const submit = doc.querySelector('#submit-btn')!;
    const next = doc.querySelector('#next-btn')!;
    const reject = doc.querySelector('#reject-btn')!;
    const skip = doc.querySelector('[name="skip-action"]')!;

    const s1 = generateRobustSelector(submit, doc);
    expect(s1).toBe('[data-testid="ls-submit"]');
    expect(doc.querySelector(s1)).toBe(submit);

    const s2 = generateRobustSelector(next, doc);
    expect(s2).toBe('button[aria-label="Next task"]');
    expect(doc.querySelector(s2)).toBe(next);

    const s3 = generateRobustSelector(reject, doc);
    expect(s3).toBe('#reject-btn');
    expect(doc.querySelector(s3)).toBe(reject);

    const s4 = generateRobustSelector(skip, doc);
    expect(s4).toBe('button[name="skip-action"]');
    expect(doc.querySelector(s4)).toBe(skip);
  });

  it('rejects dynamic IDs (numeric, hex hash, React useId) and hash-like classes', () => {
    const doc = makeDoc(`
      <main id="workspace">
        <div class="toolbar css-1a2b3c4 active">
          <button id="987654" class="btn-primary sc-bdVaJa hover">Save</button>
          <button id=":r1a:" class="btn-danger css-9f8e7d6">Reject</button>
          <button id="el-a1b2c3d4e5f6" class="btn-secondary">Skip</button>
        </div>
      </main>
    `);

    const save = doc.querySelectorAll('button')[0];
    const reject = doc.querySelectorAll('button')[1];
    const skip = doc.querySelectorAll('button')[2];

    for (const btn of [save, reject, skip]) {
      const sel = generateRobustSelector(btn, doc);
      expect(sel).not.toContain('987654');
      expect(sel).not.toContain(':r1a:');
      expect(sel).not.toContain('a1b2c3d4e5f6');
      expect(sel).not.toContain('css-1a2b3c4');
      expect(sel).not.toContain('sc-bdVaJa');
      expect(sel).not.toContain('hover');
      const matches = doc.querySelectorAll(sel);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toBe(btn);
    }
  });

  it('disambiguates duplicate data-testid or identical sibling buttons via ancestor context', () => {
    const doc = makeDoc(`
      <section id="panel-a">
        <div class="actions">
          <button data-testid="action-btn">Confirm A</button>
        </div>
      </section>
      <section id="panel-b">
        <div class="actions">
          <button data-testid="action-btn">Confirm B</button>
        </div>
      </section>
    `);

    const buttons = doc.querySelectorAll('button');
    const selA = generateRobustSelector(buttons[0], doc);
    const selB = generateRobustSelector(buttons[1], doc);

    expect(selA).not.toBe(selB);
    expect(doc.querySelectorAll(selA)).toHaveLength(1);
    expect(doc.querySelector(selA)).toBe(buttons[0]);
    expect(doc.querySelectorAll(selB)).toHaveLength(1);
    expect(doc.querySelector(selB)).toBe(buttons[1]);
  });

  it('handles special characters and leading-digit IDs safely', () => {
    const doc = makeDoc(`
      <div>
        <button id="1st-submit">Submit</button>
        <button aria-label='Quote "Submit"'>Quoted</button>
      </div>
    `);

    const b1 = doc.querySelectorAll('button')[0];
    const b2 = doc.querySelectorAll('button')[1];

    const sel1 = generateRobustSelector(b1, doc);
    expect(doc.querySelectorAll(sel1)).toHaveLength(1);
    expect(doc.querySelector(sel1)).toBe(b1);

    const sel2 = generateRobustSelector(b2, doc);
    expect(doc.querySelectorAll(sel2)).toHaveLength(1);
    expect(doc.querySelector(sel2)).toBe(b2);
  });
});
