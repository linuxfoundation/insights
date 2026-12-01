// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { renderMentionBody } from './mention-body';

const toDom = (html: string) => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
};

describe('renderMentionBody', () => {
  it('drops forms, inputs, buttons, styles, images and links', () => {
    const html = renderMentionBody(
      '<style>body{display:none}</style><form action="https://evil.example"><input name="pw"><button>Go</button></form>' +
        '<img src="https://evil.example/t.gif"><a href="https://evil.example">click</a><dialog open>x</dialog>',
      1000,
    );
    const dom = toDom(html);

    expect(dom.querySelector('style, form, input, button, img, a, dialog')).toBeNull();
    expect(html).not.toContain('display:none');
    expect(dom.textContent).toContain('click');
  });

  it('keeps text formatting but strips attributes', () => {
    const html = renderMentionBody(
      '<p class="x" style="position:fixed">Hi <strong onclick="x()">there</strong> <code>npm i</code></p>',
      1000,
    );

    expect(html).toBe('<p>Hi <strong>there</strong> <code>npm i</code></p>');
  });

  it('truncates before sanitizing so no tag is left unterminated', () => {
    const body = `<p>${'a'.repeat(140)}<strong>${'b'.repeat(200)}</strong></p>`;
    for (const max of [150, 300]) {
      const html = renderMentionBody(body, max);
      expect(toDom(html).innerHTML).toBe(html);
      expect(html.startsWith('<p>')).toBe(true);
      expect(html.endsWith('</p>')).toBe(true);
    }
  });

  it('returns an empty string for missing bodies', () => {
    expect(renderMentionBody('', 300)).toBe('');
    expect(renderMentionBody(undefined, 300)).toBe('');
  });
});
