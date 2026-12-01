import {NextResponse} from 'next/server';
import {redeliveryApiKeyError} from 'lib/redelivery-api-key.mjs';
import {RedeliveryError,validRedeliveryDay,validateRedeliveryInput,mutateRedelivery,readRedelivery,readRedeliveryOrders} from 'lib/caution-redelivery.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const json = (body,status=200) => NextResponse.json(body,{status,headers:{'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}});
async function respond(request,work) {
  const denied = redeliveryApiKeyError(request);
  if (denied) return json({error:'共有データの認証を確認してください。'},denied);
  try {return await work();}
  catch (error) {return json({error:error instanceof RedeliveryError ? error.message : '共有データベースに接続できませんでした。'},error instanceof RedeliveryError ? error.status : 503);}
}
export function GET(request) {
  return respond(request,async()=>{
    const date = request.nextUrl.searchParams.get('date');
    if (!validRedeliveryDay(date)) return json({error:'対象日が不正です。'},400);
    const startTime=request.nextUrl.searchParams.get('startTime') ?? undefined;
    const endTime=request.nextUrl.searchParams.get('endTime') ?? undefined;
    if(request.nextUrl.searchParams.get('details')==='1'){
      const company=request.nextUrl.searchParams.get('company');
      const batchId=request.nextUrl.searchParams.get('batchId');
      return json(await readRedeliveryOrders(date,{startTime,endTime,company,batchId}));
    }
    return json(await readRedelivery(date,{startTime,endTime}));
  });
}
export function POST(request) {
  return respond(request,async()=>{
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return json({error:'JSON データを送信してください。'},400);
    if (Number(request.headers.get('content-length') || 0)>150000) return json({error:'送信データが大きすぎます。'},413);
    const text = await request.text();
    if (text.length>150000) return json({error:'送信データが大きすぎます。'},413);
    let input;try {input=JSON.parse(text);} catch {return json({error:'JSON データが不正です。'},400);}
    return json(await mutateRedelivery(validateRedeliveryInput(input)));
  });
}
