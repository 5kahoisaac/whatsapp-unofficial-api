import { describe, expect, it } from 'vitest';
import { hasLink, linkify } from '../web/src/lib/linkify';

describe('linkify', () => {
  it('wraps a bare URL in a new-tab anchor', () => {
    const html = linkify('see https://example.com now');
    expect(html).toContain('<a href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it('adds a scheme to a www link', () => {
    expect(linkify('www.example.com')).toContain('href="https://www.example.com"');
  });

  it('escapes markup a sender wrote', () => {
    const html = linkify('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('escapes a javascript: URL rather than linking it', () => {
    const html = linkify('javascript:alert(1)');
    expect(html).not.toContain('<a href="javascript:');
  });

  it('does not let a crafted link break out of the href', () => {
    const html = linkify('https://example.com/"><script>alert(1)</script>');
    expect(html).not.toContain('<script>');
  });

  it('leaves trailing punctuation outside the link', () => {
    const html = linkify('go to https://example.com.');
    expect(html).toContain('>https://example.com</a>.');
  });

  it('links several URLs in one message', () => {
    const html = linkify('a https://one.com b https://two.com');
    expect(html.match(/<a /g)).toHaveLength(2);
  });

  it('leaves plain text untouched', () => {
    expect(linkify('just text')).toBe('just text');
  });

  it('detects whether text has a link', () => {
    expect(hasLink('see https://example.com')).toBe(true);
    expect(hasLink('no links here')).toBe(false);
  });
});
