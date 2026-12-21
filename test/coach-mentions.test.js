const test = require('node:test');
const assert = require('node:assert/strict');
const {campaignMessages, tagsOwner} = require('../campaign-messages');

// Fake ids only.
const OWNER = '100000000000000001', COACH = '200000000000000002', CREATOR = '300000000000000003', OTHER = '400000000000000004';
const GUILD = '900000000000000009', CH = '500000000000000005', CH2 = '600000000000000006';
const NOW = Date.UTC(2026, 11, 21, 4, 0);
let n = 0;
const row = (discordUserId, content, minAgo, channelId = CH, authorUid = 'uid-' + discordUserId) => ({
  messageId: String(700000000000000000n + BigInt(++n)), channelId, discordUserId, authorUid,
  sentAt: new Date(NOW - minAgo * 60000).toISOString(), content, deletedAt: null });

function setup(rows, opts = {}) {
  const m = campaignMessages({ active: () => true, programs: [{ cid: 'capcut', id: 'lp-1' }], now: () => NOW,
    call: async (name, { campaignId }) => ({ campaignId, connected: true, guildId: GUILD, rows, nextOffset: null }),
    owner: OWNER, coaches: new Map([[COACH, 'Coach A']]), ...opts });
  const state = { campaigns: [{ id: 'capcut', lpId: 'lp-1', creators: [{ id: 'c1', name: 'Creator', discordUserId: CREATOR }] }] };
  return { m, state };
}

test('tag detection ignores quotes, code and other ids', () => {
  assert(tagsOwner(`hey <@${OWNER}> quick q`, OWNER));
  assert(tagsOwner(`<@!${OWNER}>`, OWNER));
  assert(!tagsOwner(`> <@${OWNER}> said this`, OWNER));
  assert(!tagsOwner('`<@' + OWNER + '>`', OWNER));
  assert(!tagsOwner('```\n<@' + OWNER + '>\n```', OWNER));
  assert(!tagsOwner(`<@${OWNER}9>`, OWNER));
  assert(!tagsOwner(`<@${OWNER}>`, null));
});

test('coach tags are listed, creator and unknown tags are not, owner reply marks answered', async () => {
  const rows = [
    row(COACH, `<@${OWNER}> creator has no channel`, 300),
    row(CREATOR, `<@${OWNER}> approve pls`, 200),
    row(OTHER, `<@${OWNER}> hi`, 190),
    row(OWNER, 'on it', 100),
    row(COACH, `<@${OWNER}> can she come back?`, 60, CH2),
  ];
  const { m, state } = setup(rows);
  await m.poll();
  const c = m.view(state).campaigns[0];
  assert.equal(c.coachMentions.length, 2);
  const [newest, oldest] = c.coachMentions;
  assert.equal(newest.channelId, CH2);
  assert.equal(newest.answered, false);
  assert.equal(newest.coach, 'Coach A');
  assert.equal(newest.waitingMin, 60);
  assert.equal(oldest.answered, true);
  assert.equal(oldest.waitingMin, 0);
});

test('repeated polls do not duplicate mentions and old ones age out', async () => {
  const rows = [row(COACH, `<@${OWNER}> one`, 120), row(COACH, `<@${OWNER}> two`, 30)];
  let clock = NOW;
  const { m, state } = setup(rows, { now: () => clock });
  await m.poll(); await m.poll();
  assert.deepEqual(m.view(state).campaigns[0].coachMentions.map(x => x.text), ['@you two', '@you one']);
  clock = NOW + 7 * 1440 * 60000 - 60 * 60000; // 7 days later: the 2h-old one is past the window, the 30m-old one is not
  assert.deepEqual(m.view(state).campaigns[0].coachMentions.map(x => x.text), ['@you two']);
});

test('off without an owner id; without a coach list any non-creator account counts', async () => {
  const rows = [row(OTHER, `<@${OWNER}> staff q`, 10), row(CREATOR, `<@${OWNER}> creator q`, 5),
    row(OTHER, `<@${OWNER}> bot`, 4, CH, null)];
  let { m, state } = setup(rows, { owner: null });
  await m.poll();
  assert.equal('coachMentions' in m.view(state).campaigns[0], false);
  ({ m, state } = setup(rows, { coaches: new Map() }));
  await m.poll();
  const list = m.view(state).campaigns[0].coachMentions;
  assert.deepEqual(list.map(x => x.text), ['@you staff q']);
  assert.equal(list[0].coach, 'Staff');
});

test('failed sync shows no mentions instead of stale ones', async () => {
  const { state } = setup([]);
  const m = campaignMessages({ active: () => true, programs: [{ cid: 'capcut', id: 'lp-1' }], now: () => NOW,
    owner: OWNER, call: async () => { throw Error('down'); } });
  await m.poll();
  const v = m.view(state);
  assert.equal(v.messageSync.capcut, 'failed');
  assert.equal(v.campaigns[0].coachMentions, undefined);
});

test('a failed poll after a good one flags the kept list, and coverage reflects the synced window', async () => {
  let fail = false;
  const rows = [row(COACH, `<@${OWNER}> q`, 30)];
  const { state } = setup([]);
  const m = campaignMessages({ active: () => true, programs: [{ cid: 'capcut', id: 'lp-1' }], now: () => NOW,
    owner: OWNER, coaches: new Map([[COACH, 'Coach A']]),
    call: async (name, { campaignId }) => { if (fail) throw Error('down'); return { campaignId, connected: true, guildId: GUILD, rows, nextOffset: null }; } });
  await m.poll();
  let c = m.view(state).campaigns[0];
  assert.equal(c.coachMentionsSync, 'ok');
  assert.equal(c.coachMentionsFrom, new Date(NOW - 24 * 3600000).toISOString()); // first sync covers 24h, not 7 days
  fail = true;
  await m.poll();
  c = m.view(state).campaigns[0];
  assert.equal(c.coachMentionsSync, 'failed');
  assert.equal(c.coachMentions.length, 1);
});
