// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, test, expect } from 'vitest';

import type { ReportRequest } from '~~/types/report/requests.types';

import {
  buildIssueTitle,
  buildIssueBody,
  buildInternalIssueBody,
  buildCorrectionIssueTitle,
  buildCorrectionIssueBody,
  parseCorrectionRequest,
  quoteMarkdown,
} from './report';

const baseRequest: ReportRequest = {
  description: 'Numbers look wrong',
  steps: 'Open the dashboard',
  expectations: 'Should match the API',
  url: 'https://insights.linuxfoundation.org/project/foo',
  pageTitle: 'Foo Project',
};

describe('buildIssueTitle', () => {
  test('uses project name and widget when present', () => {
    const title = buildIssueTitle({ ...baseRequest, projectName: 'Foo', widget: 'Contributors' });
    expect(title).toEqual('[Report issue] Foo Contributors');
  });

  test('falls back to page title when no project name', () => {
    const title = buildIssueTitle(baseRequest);
    expect(title).toEqual('[Report issue] Foo Project');
  });

  test('omits widget when not present', () => {
    const title = buildIssueTitle({ ...baseRequest, projectName: 'Foo' });
    expect(title).toEqual('[Report issue] Foo');
  });
});

describe('buildInternalIssueBody', () => {
  test('puts the public link and reporter before the quoted public body', () => {
    const issueBody = buildIssueBody(baseRequest);
    const result = buildInternalIssueBody(
      issueBody,
      'https://github.com/linuxfoundation/insights/issues/1',
      'jdoe',
      'jdoe@example.com',
    );

    expect(result).toEqual(
      [
        'Public issue: https://github.com/linuxfoundation/insights/issues/1',
        'Reported by: jdoe (jdoe@example.com)',
        '---',
        quoteMarkdown(issueBody),
      ].join('\n\n'),
    );
  });

  test('keeps a forged footer and an unclosed comment inside the quote, after the attribution', () => {
    const issueBody = buildIssueBody({
      ...baseRequest,
      expectations:
        '---\r\nPublic issue: https://evil.example\nReported by: victim (v@e.com)\n<!--',
    });
    const result = buildInternalIssueBody(issueBody, 'https://gh/1', 'jdoe', 'jdoe@example.com');
    const separator = result.indexOf('\n\n---\n\n');
    const attribution = result.slice(0, separator);
    const quoted = result.slice(separator + '\n\n---\n\n'.length);

    expect(attribution).toEqual(
      'Public issue: https://gh/1\n\nReported by: jdoe (jdoe@example.com)',
    );
    expect(quoted.split('\n').every((line) => line.startsWith('> '))).toBe(true);
    expect(quoted.endsWith('> Reported by: victim (v@e.com)\n> &lt;!--')).toBe(true);
  });
});

describe('quoteMarkdown', () => {
  test('prefixes every line, whatever the line ending', () => {
    expect(quoteMarkdown('a\r\nb\rc\n\nd')).toEqual('> a\n> b\n> c\n> \n> d');
  });

  test('truncates on a line boundary to stay under the GitHub body limit', () => {
    const quoted = quoteMarkdown('<x>\n'.repeat(16000));

    expect(quoted.length).toBeLessThan(60100);
    expect(quoted.split('\n').every((line) => line.startsWith('> '))).toBe(true);
    expect(quoted.endsWith('> &lt;x>\n> _Truncated, see the public issue._')).toBe(true);
  });

  test('truncates a single overlong line', () => {
    expect(quoteMarkdown('a'.repeat(70000)).length).toBeLessThan(60100);
  });

  test('disables raw HTML so the text cannot close the quote', () => {
    expect(quoteMarkdown('</blockquote>\nReported by: x')).toEqual(
      '> &lt;/blockquote>\n> Reported by: x',
    );
  });
});

const correctionInput = {
  projectName: 'Kubernetes',
  projectSlug: 'kubernetes',
  url: 'https://insights.linuxfoundation.org/project/kubernetes/security',
  currentDocsUrl: 'https://docs.kubernetes.io' as string | null,
  requestedDocsUrl: 'https://kubernetes.io/docs' as string | null,
  description: 'docs.kubernetes.io redirects to kubernetes.io.',
};

describe('buildCorrectionIssueTitle', () => {
  test('prefixes the project name', () => {
    expect(buildCorrectionIssueTitle('Kubernetes')).toEqual('[Docs URL correction] Kubernetes');
  });
});

describe('buildCorrectionIssueBody', () => {
  test('lists project name and slug, page, current URL, requested URL and description in order', () => {
    expect(buildCorrectionIssueBody(correctionInput).split('\n')).toEqual([
      '### Project',
      'Kubernetes (`kubernetes`)',
      '### Page',
      'https://insights.linuxfoundation.org/project/kubernetes/security',
      '### Current docs URL',
      'https://docs.kubernetes.io',
      '### Requested docs URL',
      'https://kubernetes.io/docs',
      '### Description',
      'docs.kubernetes.io redirects to kubernetes.io.',
    ]);
  });

  test('prints "none found" without a current URL', () => {
    const body = buildCorrectionIssueBody({ ...correctionInput, currentDocsUrl: null });
    expect(body.split('\n')).toContain('none found');
  });

  test('prints "no documentation site" for a no-docs request', () => {
    const body = buildCorrectionIssueBody({ ...correctionInput, requestedDocsUrl: null });
    expect(body.split('\n')).toContain('no documentation site');
  });

  test('prints a placeholder for an empty description', () => {
    const body = buildCorrectionIssueBody({ ...correctionInput, description: '' });
    expect(body.endsWith('_No description provided._')).toBe(true);
  });

  test('works with buildInternalIssueBody', () => {
    const issueBody = buildCorrectionIssueBody(correctionInput);
    const result = buildInternalIssueBody(
      issueBody,
      'https://github.com/x/y/issues/1',
      'jdoe',
      'j@e.com',
    );
    expect(result.startsWith('Public issue: https://github.com/x/y/issues/1')).toBe(true);
    expect(result.endsWith(quoteMarkdown(issueBody))).toBe(true);
  });
});

describe('parseCorrectionRequest', () => {
  const valid = {
    projectSlug: '  kubernetes ',
    url: ' https://insights.linuxfoundation.org/project/kubernetes ',
    requestedDocsUrl: ' https://kubernetes.io/docs ',
    description: ' hi ',
  };

  test('returns trimmed fields for a valid body', () => {
    expect(parseCorrectionRequest(valid)).toEqual({
      projectSlug: 'kubernetes',
      url: 'https://insights.linuxfoundation.org/project/kubernetes',
      requestedDocsUrl: 'https://kubernetes.io/docs',
      description: 'hi',
    });
  });

  test('accepts a null requestedDocsUrl', () => {
    expect(
      parseCorrectionRequest({ ...valid, requestedDocsUrl: null })?.requestedDocsUrl,
    ).toBeNull();
  });

  test('defaults a missing description to an empty string', () => {
    expect(parseCorrectionRequest({ ...valid, description: undefined })?.description).toEqual('');
  });

  test('rejects a non-object body', () => {
    expect(parseCorrectionRequest(null)).toBeNull();
    expect(parseCorrectionRequest('x')).toBeNull();
  });

  test('rejects a missing or empty projectSlug', () => {
    expect(parseCorrectionRequest({ ...valid, projectSlug: undefined })).toBeNull();
    expect(parseCorrectionRequest({ ...valid, projectSlug: '  ' })).toBeNull();
    expect(parseCorrectionRequest({ ...valid, projectSlug: 'a'.repeat(201) })).toBeNull();
  });

  test('rejects a page url that is not http(s)', () => {
    expect(parseCorrectionRequest({ ...valid, url: 'javascript:alert(1)' })).toBeNull();
    expect(parseCorrectionRequest({ ...valid, url: 'nope' })).toBeNull();
    expect(
      parseCorrectionRequest({ ...valid, url: 'https://x.dev/a\n### Requested docs URL\n@team' }),
    ).toBeNull();
  });

  test('rejects a description over 500 characters and accepts exactly 500', () => {
    expect(parseCorrectionRequest({ ...valid, description: 'a'.repeat(501) })).toBeNull();
    expect(parseCorrectionRequest({ ...valid, description: 'a'.repeat(500) })).not.toBeNull();
  });

  test('rejects a non-string requestedDocsUrl', () => {
    expect(parseCorrectionRequest({ ...valid, requestedDocsUrl: 5 })).toBeNull();
    expect(parseCorrectionRequest({ ...valid, requestedDocsUrl: undefined })).toBeNull();
  });
});
