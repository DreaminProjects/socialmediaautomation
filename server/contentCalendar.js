// GrowthOS content calendar + draft approval workflow.
// Pure Node, zero dependencies, no external APIs: a done-for-you operator
// drafts posts for a Nepal SMB client, the owner approves/rejects, and only
// approved drafts can be scheduled. Publishing itself stays with the
// existing scheduler/integrations; this module never publishes.
import fs from 'fs';
import path from 'path';

export const CHANNELS = ['facebook', 'instagram', 'tiktok'];
export const LANGUAGES = ['en', 'ne', 'mixed'];
export const STATUSES = ['draft', 'in_review', 'approved', 'rejected', 'scheduled'];

// action -> { from: [allowed statuses], to }
export const TRANSITIONS = {
  submit:   { from: ['draft', 'rejected'], to: 'in_review' },
  approve:  { from: ['in_review'], to: 'approved' },
  reject:   { from: ['in_review'], to: 'rejected' },
  schedule: { from: ['approved'], to: 'scheduled' },
  unschedule: { from: ['scheduled'], to: 'approved' },
};

const clean = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function validateDraft(input = {}) {
  const errors = [];
  const draft = {
    clientName: clean(input.clientName, 120),
    channel: clean(input.channel, 20).toLowerCase() || 'facebook',
    language: clean(input.language, 10).toLowerCase() || 'mixed',
    title: clean(input.title, 160),
    caption: clean(input.caption, 2200),
    mediaUrl: clean(input.mediaUrl, 500),
    scheduledFor: clean(input.scheduledFor, 40) || null, // ISO, Asia/Katmandu wall time chosen by operator
  };
  if (!draft.clientName) errors.push('clientName is required');
  if (!draft.title) errors.push('title is required');
  if (!draft.caption) errors.push('caption is required');
  if (!CHANNELS.includes(draft.channel)) errors.push(`channel must be one of ${CHANNELS.join(', ')}`);
  if (!LANGUAGES.includes(draft.language)) errors.push(`language must be one of ${LANGUAGES.join(', ')}`);
  if (draft.scheduledFor && Number.isNaN(Date.parse(draft.scheduledFor))) errors.push('scheduledFor must be a valid ISO date-time');
  return { draft, errors };
}

export function createStore(filePath) {
  const load = () => {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return []; }
  };
  const save = (items) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf8');
  };
  const stamp = (item, action, actor, note) => item.history.push({
    action, actor: clean(actor, 80) || 'operator', note: clean(note, 300), at: new Date().toISOString(),
  });

  return {
    list({ status, clientName } = {}) {
      return load()
        .filter((i) => (!status || i.status === status) && (!clientName || i.clientName === clientName))
        .sort((a, b) => String(a.scheduledFor || a.createdAt).localeCompare(String(b.scheduledFor || b.createdAt)));
    },
    create(input, actor) {
      const { draft, errors } = validateDraft(input);
      if (errors.length) return { errors };
      const items = load();
      const item = {
        id: `post_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ...draft, status: 'draft', history: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      stamp(item, 'created', actor);
      items.push(item); save(items);
      return { item };
    },
    update(id, input, actor) {
      const items = load();
      const item = items.find((i) => i.id === id);
      if (!item) return { errors: ['not found'], status: 404 };
      if (item.status === 'scheduled') return { errors: ['unschedule before editing a scheduled post'] };
      const { draft, errors } = validateDraft({ ...item, ...input });
      if (errors.length) return { errors };
      Object.assign(item, draft);
      // Editing approved copy invalidates the approval: owner must re-approve.
      if (item.status === 'approved') item.status = 'draft';
      item.updatedAt = new Date().toISOString();
      stamp(item, 'edited', actor);
      save(items);
      return { item };
    },
    transition(id, action, { actor, note, scheduledFor } = {}) {
      const rule = TRANSITIONS[action];
      if (!rule) return { errors: [`unknown action: ${action}`] };
      const items = load();
      const item = items.find((i) => i.id === id);
      if (!item) return { errors: ['not found'], status: 404 };
      if (!rule.from.includes(item.status)) {
        return { errors: [`cannot ${action} a post in status "${item.status}" (allowed from: ${rule.from.join(', ')})`] };
      }
      if (action === 'reject' && !clean(note)) return { errors: ['reject requires a note so the operator knows what to fix'] };
      if (action === 'schedule') {
        const when = clean(scheduledFor, 40) || item.scheduledFor;
        if (!when || Number.isNaN(Date.parse(when))) return { errors: ['schedule requires a valid scheduledFor date-time'] };
        item.scheduledFor = when;
      }
      item.status = rule.to;
      item.updatedAt = new Date().toISOString();
      stamp(item, action, actor, note);
      save(items);
      return { item };
    },
    // Calendar view: items grouped by YYYY-MM-DD (scheduledFor, else createdAt).
    calendar() {
      const days = {};
      for (const item of this.list()) {
        const day = String(item.scheduledFor || item.createdAt).slice(0, 10);
        (days[day] ||= []).push(item);
      }
      return days;
    },
    summary() {
      const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const i of load()) if (i.status in counts) counts[i.status]++;
      return counts;
    },
  };
}

// 7-day starter plan for common Nepal SMB types. Deterministic templates,
// no AI/API call: operator edits, owner approves.
const PILLARS = [
  ['Product spotlight', 'Aaja ko special: {product}. Price ra details ko lagi message garnus.'],
  ['Customer proof', 'Hamro happy customer ko experience sunus. Dhanyabad!'],
  ['How-to tip', 'Ghar sajilo banaune sano tip: {tip}'],
  ['Offer', 'Limited offer: {offer}. Stock sakinu aghi order garnus.'],
  ['Behind the scenes', 'Pasal bhitra ko kaam kasari huncha, hernus.'],
  ['FAQ', 'Dherai sodhine prashna ko jawaf: {faq}'],
  ['Weekend call', 'Weekend ma pasal aayera hernus, wa WhatsApp ma order garnus.'],
];
export function seedPlan({ clientName, businessType = 'shop', channel = 'facebook', startDate } = {}) {
  const start = startDate && !Number.isNaN(Date.parse(startDate)) ? new Date(startDate) : new Date();
  return PILLARS.map(([title, caption], i) => {
    const when = new Date(start); when.setDate(when.getDate() + i); when.setHours(10, 0, 0, 0);
    return {
      clientName, channel, language: 'mixed',
      title: `${title} — ${businessType}`,
      caption: caption.replace('{product}', 'hamro best-selling product')
        .replace('{tip}', 'sano change le thulo farak parchha')
        .replace('{offer}', 'yo hapta special discount')
        .replace('{faq}', 'delivery Kathmandu valley bhitra uplabdha chha'),
      scheduledFor: when.toISOString(),
    };
  });
}
