import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLeagueInviteLink,
  extractInviteCodeFromSearch,
  normalizeInviteCode,
  stripInviteCodeFromUrl,
} from '../src/utils/inviteLink.ts';

describe('League Invite Link Utilities', () => {
  it('normalizes plain codes, lowercase strings and full URLs', () => {
    assert.equal(normalizeInviteCode('  sup-a1b2 '), 'SUP-A1B2');
    assert.equal(
      normalizeInviteCode('https://alxdln.github.io/SuperManager/?code=sup-9z8y'),
      'SUP-9Z8Y'
    );
    assert.equal(normalizeInviteCode(''), '');
    assert.equal(normalizeInviteCode(null), '');
  });

  it('extracts invite code from location search string', () => {
    assert.equal(extractInviteCodeFromSearch('?code=sup-77aa'), 'SUP-77AA');
    assert.equal(extractInviteCodeFromSearch('?foo=1&code=SUP-1234&bar=2'), 'SUP-1234');
    assert.equal(extractInviteCodeFromSearch('?foo=bar'), null);
    assert.equal(extractInviteCodeFromSearch(''), null);
  });

  it('builds invite link using real origin and pathname including subpath', () => {
    assert.equal(
      buildLeagueInviteLink('sup-x1y2', {
        origin: 'https://alxdln.github.io',
        pathname: '/SuperManager/',
      }),
      'https://alxdln.github.io/SuperManager/?code=SUP-X1Y2'
    );
    assert.equal(buildLeagueInviteLink(''), '');
  });

  it('strips only code parameter from URL while preserving other params and hash', () => {
    assert.equal(
      stripInviteCodeFromUrl('https://alxdln.github.io/SuperManager/?foo=1&code=SUP-1234#top'),
      '/SuperManager/?foo=1#top'
    );
    assert.equal(
      stripInviteCodeFromUrl('https://alxdln.github.io/SuperManager/?code=SUP-1234'),
      '/SuperManager/'
    );
  });
});
