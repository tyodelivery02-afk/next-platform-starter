import { NextResponse } from 'next/server';
import { requirePopulationSession } from '../../../../lib/server-session';
import { callLineSheets } from '../../../../lib/line-text.mjs';

export const runtime = 'nodejs';

async function handle(request, action, data = {}) {
    try {
        const denied = await requirePopulationSession(request);
        if (denied) return denied;
        const { groups } = await callLineSheets(action, data, AbortSignal.timeout(15000));
        return NextResponse.json({ groups }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        return NextResponse.json({ error: error.message || 'LINE連携設定を読み込めませんでした。' }, { status: 502 });
    }
}

export async function GET(request) {
    return handle(request, 'lineBindings');
}

export async function POST(request) {
    const input = await request.json().catch(() => null);
    if (!/^C[a-f0-9]{32}$/i.test(input?.groupId ?? '') ||
        (input.remove !== true && !/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+(?:[/?#]|$)/.test(input.url ?? ''))) {
        return NextResponse.json({ error: 'グループと Google スプレッドシートの URL を確認してください。' }, { status: 400 });
    }
    return handle(request, input.remove === true ? 'lineUnbind' : 'lineBind', { groupId: input.groupId, url: input.url });
}
