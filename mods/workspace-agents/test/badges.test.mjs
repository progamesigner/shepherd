import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeFor } from '../badges.js';

const terminal = (labels) => ({ labels });

test('explicit badge wins, limits text, and accepts only http(s) links', () => {
  const b = badgeFor(terminal({
    'shepherd.badge': JSON.stringify({ text: 'A very long custom label exceeds limit', url: 'javascript:alert(1)', color: '#abc' }),
    'shepherd.issue': JSON.stringify({ n: 4, url: 'https://example.com/4' }),
  }));
  assert.equal(b.text, 'A very long custom label');
  assert.equal(b.url, null);
  assert.equal(b.color, '#aabbcc');
});

test('plain custom badge, issue, CI, preview, PR, diff and worktree fallback', () => {
  assert.equal(badgeFor(terminal({ 'shepherd.badge': ' ready ' })).text, 'ready');
  assert.equal(badgeFor(terminal({ 'shepherd.issue': JSON.stringify({ n: 4, url: 'https://example.com/4' }) })).text, 'Issue #4');
  assert.equal(badgeFor(terminal({ 'shepherd.ci': JSON.stringify({ state: 'failed', url: 'https://example.com/build' }) })).text, 'CI failed');
  assert.equal(badgeFor(terminal({ 'shepherd.preview': 'https://example.com/preview' })).text, 'Preview');
  assert.equal(badgeFor(terminal({ 'shepherd.session': JSON.stringify({ pr: { n: 8, kind: 'mr', url: 'https://example.com/8' } }) })).text, '!8');
  assert.equal(badgeFor(terminal({}), { dirty: 2 }).text, 'Diff ±2');
  assert.equal(badgeFor(terminal({}), { linked: true }).text, 'Worktree');
});

test('CI decorates a PR and malformed or unsafe labels are ignored', () => {
  const b = badgeFor(terminal({
    'shepherd.session': JSON.stringify({ pr: { n: 8, kind: 'pr', url: 'https://example.com/8' } }),
    'shepherd.ci': JSON.stringify({ state: 'success', url: 'https://example.com/build' }),
  }));
  assert.equal(b.text, '#8 ✓');
  assert.equal(b.url, 'https://example.com/8');
  assert.equal(badgeFor(terminal({ 'shepherd.preview': 'javascript:alert(1)' })), null);
  assert.equal(badgeFor(terminal({ 'shepherd.issue': '{bad json}' })), null);
});

test('only suppress Git badges from the same location as the space header', () => {
  const git = { dirty: 8, linked: true };
  assert.equal(badgeFor(terminal({}), git, git), null);
  assert.equal(badgeFor(terminal({}), git, { ...git }).text, 'Diff ±8');
  assert.equal(badgeFor(terminal({ 'shepherd.badge': 'ready' }), git, git).text, 'ready');
});
