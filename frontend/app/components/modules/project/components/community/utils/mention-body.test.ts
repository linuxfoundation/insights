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

  it('keeps text formatting but strips attributes, including data- and aria-', () => {
    const html = renderMentionBody(
      '<p class="x" style="position:fixed" data-v-123 aria-hidden="true">Hi <strong onclick="x()">there</strong> <code>npm i</code></p>',
      1000,
    );

    expect(html).toBe('<p>Hi <strong>there</strong> <code>npm i</code></p>');
  });

  it('drops svg and math content', () => {
    expect(
      renderMentionBody('<svg><style>x</style><a href="javascript:alert(1)">y</a></svg>', 1000),
    ).toBe('');
    expect(renderMentionBody('<math><mi><style>x</style></mi></math>', 1000)).toBe('');
  });

  it('truncates visible text so markup does not eat the budget', () => {
    const body = `<p>${'a'.repeat(140)}<strong>${'b'.repeat(200)}</strong></p>`;

    expect(renderMentionBody(body, 150)).toBe(
      `<p>${'a'.repeat(140)}<strong>${'b'.repeat(10)}...</strong></p>`,
    );
    expect(
      renderMentionBody(`<a href="https://x.example/${'x'.repeat(320)}">link</a> real text`, 300),
    ).toBe('link real text');
  });

  it('marks a cut that lands exactly on a node boundary', () => {
    expect(renderMentionBody('<p>abc<strong>def</strong></p>', 3)).toBe('<p>abc...</p>');
    expect(renderMentionBody('<p>abc<strong>def</strong></p>', 6)).toBe(
      '<p>abc<strong>def</strong></p>',
    );
  });

  it('cuts on characters, not UTF-16 units or entities', () => {
    expect(renderMentionBody('a &amp; b', 3)).toBe('a &amp;...');
    expect(renderMentionBody('🚀🚀🚀', 2)).toBe('🚀🚀...');
  });

  it('returns an empty string for missing bodies', () => {
    expect(renderMentionBody('', 300)).toBe('');
    expect(renderMentionBody(undefined, 300)).toBe('');
  });
});
