import { NextResponse } from 'next/server';
import { verifyLineSignature, isGroupImage, processImageEvent } from '../../../../lib/line-ocr.mjs';
import { claimLineEvent, completeLineEvent, releaseLineEvent } from '../../../../lib/line-ocr-store';
import { recognizeLineImage } from '../../../../lib/line-ocr-image';
import { callLineSheets, groupTextEvent, lineGroupName } from '../../../../lib/line-text.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request) {
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) return NextResponse.json({ error: 'LINE configuration missing' }, { status: 503 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 1024 * 1024) return new Response(null, { status: 413 });
  if (!verifyLineSignature(raw, request.headers.get('x-line-signature'), secret)) return new Response(null, { status: 401 });
  let payload;
  try { payload = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  if (!Array.isArray(payload.events)) return new Response(null, { status: 400 });
  const events = payload.events.filter(isGroupImage);
  const texts = process.env.LINE_SHEETS_GAS_URL ? payload.events.map(groupTextEvent).filter(Boolean) : [];
  if (!events.length && !texts.length) return NextResponse.json({ ok: true }); // LINE's Verify request has no events.
  const signal = AbortSignal.timeout(45000);
  let failed = false;
  let index = 0;
  const processTexts = async () => {
    for (const event of texts) {
      try {
        const result = await callLineSheets('lineIngest', { event }, signal);
        if (result.newGroup) {
          const name = await lineGroupName(event.groupId, AbortSignal.timeout(3000));
          if (name) await callLineSheets('lineGroupName', { groupId: event.groupId, name }, signal).catch(() => {});
        }
      } catch {
        failed = true;
        return; // Preserve webhook order if LINE redelivers after a write failure.
      }
    }
  };
  // Await processing before acknowledgment: a failure can be retried by LINE redelivery.
  const imageReady = process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.GEMINI_API_KEY;
  if (events.length && !imageReady) failed = true;
  const images = Array.from({ length: imageReady ? Math.min(2, events.length) : 0 }, async () => {
    while (index < events.length) {
      const event = events[index++];
      try {
        if (signal.aborted) throw new Error('Webhook deadline exceeded');
        await processImageEvent(event, {
          claim: claimLineEvent, complete: completeLineEvent, release: releaseLineEvent,
          recognize: id => recognizeLineImage(id, signal),
        });
      } catch {
        failed = true;
        // Do not log images, identifiers, message bodies, credentials or source identities.
        console.warn('LINE image processing failed');
      }
    }
  });
  await Promise.all([processTexts(), ...images]);
  return NextResponse.json({ ok: !failed }, { status: failed ? 503 : 200 });
}
