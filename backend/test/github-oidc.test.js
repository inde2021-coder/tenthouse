import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedGitHubActionsClaims } from '../src/github-oidc.js';

const now = 1_800_000_000;
const valid = {
  iss: 'https://token.actions.githubusercontent.com',
  aud: 'tenthouse-whatsapp-outbox',
  repository: 'inde2021-coder/tenthouse',
  ref: 'refs/heads/main',
  workflow_ref: 'inde2021-coder/tenthouse/.github/workflows/whatsapp-outbox.yml@refs/heads/main',
  event_name: 'schedule',
  exp: now + 300,
  nbf: now - 5
};

test('accepts the scheduled main-branch outbox workflow token', () => {
  assert.equal(isAllowedGitHubActionsClaims(valid, now), true);
});

test('accepts a JWT audience array containing the configured audience', () => {
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, aud: ['another-audience', 'tenthouse-whatsapp-outbox'] }, now), true);
});

test('rejects a token with an unrelated audience, branch, workflow or event', () => {
  for (const patch of [
    { aud: 'wrong-audience' },
    { ref: 'refs/heads/feature' },
    { workflow_ref: 'inde2021-coder/tenthouse/.github/workflows/other.yml@refs/heads/main' },
    { event_name: 'pull_request' }
  ]) assert.equal(isAllowedGitHubActionsClaims({ ...valid, ...patch }, now), false);
});

test('rejects expired or malformed time claims', () => {
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, exp: now }, now), false);
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, exp: undefined }, now), false);
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, nbf: 'not-a-time' }, now), false);
});
