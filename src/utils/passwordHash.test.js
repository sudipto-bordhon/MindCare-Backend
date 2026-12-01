import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from './passwordHash.js';

test('password hashes verify without storing the original password', async () => {
  const password = 'mindcare-test-password';
  const storedValue = await hashPassword(password);

  assert.notEqual(storedValue, password);
  assert.equal(storedValue.includes(password), false);
  assert.deepEqual(await verifyPassword(password, storedValue), {
    matches: true,
    needsUpgrade: false
  });
  assert.deepEqual(await verifyPassword('incorrect-password', storedValue), {
    matches: false,
    needsUpgrade: false
  });
});

test('legacy plaintext passwords can be detected for successful-login migration', async () => {
  assert.deepEqual(await verifyPassword('legacy-password', 'legacy-password'), {
    matches: true,
    needsUpgrade: true
  });
  assert.deepEqual(await verifyPassword('incorrect-password', 'legacy-password'), {
    matches: false,
    needsUpgrade: true
  });
});
