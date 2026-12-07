import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTextEvent } from '../lib/line-text.mjs';

test('only non-quoted group messages with a parcel and no account mentions are eligible', () => {
    const groupId = 'C' + 'a'.repeat(32);
    const event = { type: 'message', source: { type: 'group', groupId }, webhookEventId: 'event-1', timestamp: 1796600000000,
        message: { type: 'text', id: '123', text: '@All\nＥ２００７２５６１２６４' } };
    const withMessage = fields => groupTextEvent({ ...event, message: { ...event.message, ...fields } });
    assert.deepEqual(groupTextEvent(event), { groupId, eventId: 'event-1', messageId: '123', sentAt: event.timestamp, text: event.message.text });
    assert.ok(withMessage({ mention: { mentionees: [{ type: 'all' }] } }));
    assert.equal(withMessage({ mention: { mentionees: [{ type: 'all' }, { type: 'user' }] } }), null);
    assert.equal(withMessage({ quotedMessageId: '456' }), null);
    assert.equal(withMessage({ text: '@All\nE200725612641' }), null);
    assert.equal(groupTextEvent({ ...event, source: { type: 'room' } }), null);
});
