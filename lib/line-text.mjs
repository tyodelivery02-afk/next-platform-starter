const parcelPattern = /(?<![A-Z0-9])E\d{11}(?![A-Z0-9])/i;

export function groupTextEvent(event) {
    const { source, message } = event ?? {};
    if (event?.type !== 'message' || source?.type !== 'group' || !/^C[a-f0-9]{32}$/i.test(source.groupId ?? '') ||
        message?.type !== 'text' || typeof message.text !== 'string' || !/^\d+$/.test(message.id ?? '') ||
        typeof event.webhookEventId !== 'string' || !event.webhookEventId || !Number.isFinite(event.timestamp)) return null;
    const mentions = message.mention?.mentionees ?? [];
    if (message.quotedMessageId || !Array.isArray(mentions) || mentions.some(item => item?.type !== 'all') ||
        !parcelPattern.test(message.text.normalize('NFKC'))) return null;
    return { groupId: source.groupId, eventId: event.webhookEventId, messageId: message.id, sentAt: event.timestamp, text: message.text };
}

export async function callLineSheets(action, data, signal) {
    const url = process.env.LINE_SHEETS_GAS_URL?.trim();
    const key = process.env.LINE_SHEETS_BRIDGE_KEY;
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url ?? '') || !key) {
        throw new Error('LINE連携用のGAS接続設定を確認してください。');
    }
    const response = await fetch(url, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, key, ...data }), signal,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || 'LINE連携用のGASに接続できませんでした。');
    return result;
}

export async function lineGroupName(groupId, signal) {
    const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    if (!token) return '';
    try {
        const response = await fetch(`https://api.line.me/v2/bot/group/${groupId}/summary`, {
            headers: { Authorization: `Bearer ${token}` }, signal,
        });
        return response.ok ? (await response.json()).groupName || '' : '';
    } catch { return ''; }
}
