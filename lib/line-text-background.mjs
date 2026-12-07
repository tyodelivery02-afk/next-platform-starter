import { createHmac } from 'node:crypto';
import { callLineSheets, lineGroupName } from './line-text.mjs';

export const lineTextBackgroundSignature = 'x-line-text-job-signature';

export async function queueLineText(request, events, send = fetch) {
    const key = process.env.LINE_SHEETS_BRIDGE_KEY;
    if (!key) throw new Error('Missing LINE bridge key');

    const incoming = new URL(request.url);
    const local = ['localhost', '127.0.0.1'].includes(incoming.hostname);
    const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0].trim();
    const localHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(forwarded ?? '') ? forwarded : incoming.host;
    const origin = local ? `${incoming.protocol}//${localHost}` : process.env.DEPLOY_URL || process.env.DEPLOY_PRIME_URL || process.env.URL;
    if (!origin) throw new Error('Missing Netlify deployment URL');

    const endpoint = new URL('/.netlify/functions/line-text-ingest-background', origin);
    const body = JSON.stringify({ events });
    const signature = createHmac('sha256', key).update(body).digest('base64');
    const response = await send(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', [lineTextBackgroundSignature]: signature },
        body, signal: AbortSignal.timeout(1300), redirect: 'error',
    });
    if (response.status !== 202) throw new Error(`Netlify background dispatch HTTP ${response.status}`);
}

export async function runLineTextJob(events, { ingest = callLineSheets, groupName = lineGroupName } = {}) {
    const discovered = new Set();
    let stored = 0;
    let unbound = 0;
    for (const event of events) {
        const result = await ingest('lineIngest', { event }, AbortSignal.timeout(30000));
        if (result.accepted) stored++;
        else unbound++;
        if (result.newGroup) discovered.add(event.groupId);
    }
    for (const groupId of discovered) {
        const name = await groupName(groupId, AbortSignal.timeout(3000));
        if (name) await ingest('lineGroupName', { groupId, name }, AbortSignal.timeout(5000)).catch(() => {});
    }
    return { received: events.length, stored, unbound };
}
