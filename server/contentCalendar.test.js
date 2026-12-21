import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, validateDraft, seedPlan } from './contentCalendar.js';

const tmpStore = () => createStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'growthos-')), 'c.json'));
const good = { clientName: 'Himal Furniture', title: 'Sofa offer', caption: 'Dashain offer!', channel: 'facebook' };

test('validation rejects missing client/title/caption and bad channel', () => {
  assert.ok(validateDraft({}).errors.length >= 3);
  assert.ok(validateDraft({ ...good, channel: 'myspace' }).errors.some((e) => e.includes('channel')));
  assert.equal(validateDraft(good).errors.length, 0);
});

test('approval flow: draft -> in_review -> approved -> scheduled, with audit history', () => {
  const s = tmpStore();
  const { item } = s.create(good, 'operator');
  assert.equal(item.status, 'draft');
  assert.ok(s.transition(item.id, 'schedule', {}).errors, 'cannot schedule unapproved draft');
  assert.equal(s.transition(item.id, 'submit', { actor: 'operator' }).item.status, 'in_review');
  assert.equal(s.transition(item.id, 'approve', { actor: 'owner' }).item.status, 'approved');
  const done = s.transition(item.id, 'schedule', { actor: 'operator', scheduledFor: '2027-01-01T10:00:00+05:45' }).item;
  assert.equal(done.status, 'scheduled');
  assert.deepEqual(done.history.map((h) => h.action), ['created', 'submit', 'approve', 'schedule']);
  assert.equal(s.summary().scheduled, 1);
  assert.ok(Object.keys(s.calendar()).includes('2027-01-01'));
});

test('reject needs a note; rejected draft can be resubmitted', () => {
  const s = tmpStore();
  const { item } = s.create(good);
  s.transition(item.id, 'submit', {});
  assert.ok(s.transition(item.id, 'reject', {}).errors);
  assert.equal(s.transition(item.id, 'reject', { actor: 'owner', note: 'Price galat chha' }).item.status, 'rejected');
  assert.equal(s.transition(item.id, 'submit', {}).item.status, 'in_review');
});

test('editing approved copy resets it to draft for re-approval', () => {
  const s = tmpStore();
  const { item } = s.create(good);
  s.transition(item.id, 'submit', {}); s.transition(item.id, 'approve', { actor: 'owner' });
  assert.equal(s.update(item.id, { caption: 'New price!' }).item.status, 'draft');
});

test('seed plan makes 7 editable drafts for a Nepal SMB', () => {
  const plan = seedPlan({ clientName: 'Himal Furniture', businessType: 'furniture', startDate: '2027-01-04T00:00:00+05:45' });
  assert.equal(plan.length, 7);
  assert.ok(plan.every((p) => validateDraft(p).errors.length === 0));
  const s = tmpStore();
  plan.forEach((p) => s.create(p));
  assert.equal(s.summary().draft, 7);
});
