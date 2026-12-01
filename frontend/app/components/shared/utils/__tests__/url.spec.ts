// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';

import { toHttpUrl, toImageProxySrc } from '../url';

describe('toHttpUrl', () => {
  it('keeps http and https URLs as given', () => {
    expect(toHttpUrl('https://github.com/cncf')).toBe('https://github.com/cncf');
    expect(toHttpUrl('HTTP://example.org/')).toBe('HTTP://example.org/');
    expect(toHttpUrl('  https://x.com/foo  ')).toBe('https://x.com/foo');
  });

  it('prefixes https:// on scheme-less hosts', () => {
    expect(toHttpUrl('github.com/cncf')).toBe('https://github.com/cncf');
    expect(toHttpUrl('example.org:8443/docs')).toBe('https://example.org:8443/docs');
    expect(toHttpUrl('localhost:3000')).toBe('https://localhost:3000');
    expect(toHttpUrl('www.linkedin.com/company/cncf')).toBe(
      'https://www.linkedin.com/company/cncf',
    );
  });

  it('rejects non-web schemes', () => {
    expect(toHttpUrl('javascript:alert(1)')).toBeNull();
    expect(toHttpUrl('JaVaScRiPt:alert(1)')).toBeNull();
    expect(toHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(toHttpUrl('vbscript:msgbox(1)')).toBeNull();
    expect(toHttpUrl('file:///etc/passwd')).toBeNull();
  });

  it('rejects whitespace and control characters used to smuggle schemes', () => {
    expect(toHttpUrl('java\tscript:alert(1)')).toBeNull();
    expect(toHttpUrl('\u0001javascript:alert(1)')).toBeNull();
    expect(toHttpUrl('https://a.org/\nx')).toBeNull();
  });

  it('rejects empty, malformed and non-string values', () => {
    expect(toHttpUrl('')).toBeNull();
    expect(toHttpUrl('   ')).toBeNull();
    expect(toHttpUrl('https://')).toBeNull();
    expect(toHttpUrl(null)).toBeNull();
    expect(toHttpUrl(undefined)).toBeNull();
    expect(toHttpUrl(42)).toBeNull();
  });
});

describe('toImageProxySrc', () => {
  it('wraps http(s) URLs in the image proxy path', () => {
    expect(toImageProxySrc('https://cdn.example.org/logo.png?v=1')).toBe(
      '/api/image-proxy?url=https%3A%2F%2Fcdn.example.org%2Flogo.png%3Fv%3D1',
    );
  });

  it('returns an empty string for non-web or missing values', () => {
    expect(toImageProxySrc('file:///etc/passwd')).toBe('');
    expect(toImageProxySrc('')).toBe('');
    expect(toImageProxySrc(undefined)).toBe('');
  });
});
