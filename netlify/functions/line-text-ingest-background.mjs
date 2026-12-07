import { verifyLineSignature } from '../../lib/line-ocr.mjs';
import { lineTextBackgroundSignature, runLineTextJob } from '../../lib/line-text-background.mjs';

export default async function handler(request) {
    if (request.method !== 'POST') return;
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 1024 * 1024 ||
        !verifyLineSignature(raw, request.headers.get(lineTextBackgroundSignature), process.env.LINE_SHEETS_BRIDGE_KEY)) return;

    const payload = JSON.parse(raw);
    if (!Array.isArray(payload.events) || !payload.events.length) return;
    try {
        const result = await runLineTextJob(payload.events);
        console.info('LINE text ingest completed', result);
    } catch (error) {
        const reason = error.code || (error.name === 'TimeoutError' ? 'GAS_TIMEOUT' : 'GAS_UNAVAILABLE');
        console.warn('LINE text ingest failed', reason);
        throw new Error(`LINE text ingest failed: ${reason}`);
    }
}
