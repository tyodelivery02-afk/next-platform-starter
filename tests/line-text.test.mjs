import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTextEvent } from '../lib/line-text.mjs';
import { queueLineText, lineTextBackgroundSignature, runLineTextJob } from '../lib/line-text-background.mjs';
import handler from '../netlify/functions/line-text-ingest-background.mjs';

test('only non-quoted group messages with a parcel and no account mentions are eligible', () => {
    const groupId = 'C' + 'a'.repeat(32);
    const event = { type: 'message', source: { type: 'group', groupId }, webhookEventId: 'event-1', timestamp: 1796600000000,
        message: { type: 'text', id: '123', text: '@All\nＥ２００７２５６１２６４' } };
    const withMessage = fields => groupTextEvent({ ...event, message: { ...event.message, ...fields } });
    assert.deepEqual(groupTextEvent(event), { groupId, eventId: 'event-1', messageId: '123', sentAt: event.timestamp, text: event.message.text });
    assert.ok(withMessage({ mention: { mentionees: [{ type: 'all' }] } }));
    assert.equal(withMessage({ mention: { mentionees: [{ type: 'all' }, { type: 'user' }] } }), null);
    assert.equal(withMessage({ text: '@田中 一郎 @さとう　まい\nE20072561264' }), null);
    assert.equal(withMessage({ text: '@All\n＠田中様\nE20072561264', mention: { mentionees: [{ type: 'all' }] } }), null);
    assert.equal(withMessage({ text: '@allison\nE20072561264' }), null);
    assert.ok(withMessage({ text: '＠ＡＬＬ、\nE20072561264' }));
    assert.equal(withMessage({ quotedMessageId: '456' }), null);
    assert.equal(withMessage({ text: '@All\nE200725612641' }), null);
    assert.equal(groupTextEvent({ ...event, source: { type: 'room' } }), null);
});

test('webhook dispatch waits for Netlify acceptance and the signed worker writes separately', async t => {
    const env = { ...process.env };
    for (const key of ['LINE_SHEETS_BRIDGE_KEY', 'LINE_SHEETS_GAS_URL', 'URL', 'DEPLOY_URL', 'DEPLOY_PRIME_URL', 'LINE_CHANNEL_ACCESS_TOKEN']) {
        delete process.env[key];
        t.after(() => { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; });
    }
    process.env.LINE_SHEETS_BRIDGE_KEY = 'test-bridge';
    process.env.LINE_SHEETS_GAS_URL = 'https://script.google.com/macros/s/mock/exec';
    process.env.URL = 'https://mock.netlify.app';
    const incoming = new Request('https://mock.netlify.app/api/line/webhook');
    const events = [{ groupId: 'C' + 'a'.repeat(32), eventId: 'event-1', messageId: '123', sentAt: 1796600000000, text: 'E20072561264' }];
    let job;
    await queueLineText(incoming, events, async (url, init) => {
        assert.equal(url.href, 'https://mock.netlify.app/.netlify/functions/line-text-ingest-background');
        job = { url, init };
        return new Response(null, { status: 202 });
    });
    await assert.rejects(queueLineText(incoming, events, async () => new Response(null, { status: 404 })), /HTTP 404/);
    const writes = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, process.env.LINE_SHEETS_GAS_URL);
        writes.push(JSON.parse(init.body));
        return Response.json({ ok: true, accepted: true });
    });
    await handler(new Request(job.url, { ...job.init, headers: { [lineTextBackgroundSignature]: 'bad-signature' } }));
    assert.deepEqual(writes, []);
    await handler(new Request(job.url, job.init));
    assert.deepEqual(writes, [{ action: 'lineIngest', key: 'test-bridge', event: events[0] }]);
});

test('a write failure rejects the background job so Netlify can retry', async () => {
    const first = { eventId: 'one' }, second = { eventId: 'two' };
    const attempts = [];
    await assert.rejects(runLineTextJob([first, second], { ingest: async (_action, { event }) => {
        attempts.push(event);
        throw new Error('temporarily unavailable');
    } }), /temporarily unavailable/);
    assert.deepEqual(attempts, [first]);
});
