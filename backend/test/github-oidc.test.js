/** DEVELOPER NOTE (हिंदी): GitHub Actions OIDC claims allow-list tests; issuer/audience/repository/ref/workflow/event/expiry के positive और negative cases verify करें। */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('accepts scheduled main-branch outbox workflow token', () => {
  assert.equal(isAllowedGitHubActionsClaims(valid, now), true);
});

test('accepts JWT audience array containing configured audience', () => {
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, aud: ['other', 'tenthouse-whatsapp-outbox'] }, now), true);
});

test('rejects unrelated audience, branch, workflow and non-scheduled events', () => {
  for (const patch of [
    { aud: 'wrong-audience' },
    { ref: 'refs/heads/feature' },
    { workflow_ref: 'inde2021-coder/tenthouse/.github/workflows/other.yml@refs/heads/main' },
    { event_name: 'pull_request' },
    { event_name: 'workflow_dispatch' },
    { event_name: 'push' }
  ]) assert.equal(isAllowedGitHubActionsClaims({ ...valid, ...patch }, now), false);
});

test('rejects expired or malformed time claims', () => {
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, exp: now }, now), false);
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, exp: undefined }, now), false);
  assert.equal(isAllowedGitHubActionsClaims({ ...valid, nbf: 'not-a-time' }, now), false);
});


test('scheduled WhatsApp workflow fails visibly when payment reminders are skipped or pending', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/whatsapp-outbox.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('all(.paymentReminders.results[]?;'));
  assert.ok(workflow.includes('$status != "retry-pending"'));
  assert.ok(workflow.includes('$status != "skipped"'));
  assert.ok(workflow.includes('$status != "dead-letter"'));
  assert.ok(workflow.includes('$status != "error"'));
  assert.ok(workflow.includes('status == "dead-letter"'));
  assert.match(workflow, /Payment reminder for booking/);
  assert.match(workflow, /exit 1/);
});
