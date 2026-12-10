import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PrefsProvider } from '@/client/app';
import { PeerLink } from '@/client/screens/integration';

const link = 'https://inventory.example.test';
const render = (status: string, linkOrigin: string | null, mock = false) =>
  renderToStaticMarkup(createElement(PrefsProvider, {
    initialLocale: 'en',
    children: createElement(PeerLink, { status: { linkOrigin, status, mock } }),
  }));

describe('optional browser link', () => {
  it('only links a connected non-demo peer and keeps the new tab separate', () => {
    const actual = render('connected', link);
    expect(actual).toContain(`href="${link}"`);
    expect(actual).toContain('rel="noopener noreferrer"');
    expect(actual).toContain('target="_blank"');
    expect(render('revoked', link)).toBe('');
    expect(render('failed', link)).toBe('');
    expect(render('connected', null)).toBe('');
    expect(render('connected', 'javascript:void(0)')).toBe('');
    expect(render('connected', link, true)).not.toContain('href=');
  });
});
