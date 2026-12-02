import {NextResponse} from 'next/server';
import {cautionApiKeyError} from 'lib/caution-api-key.mjs';
import {BusinessAuthError,saveBusinessToken,readBusinessToken} from 'lib/caution-business-auth.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const json=(body,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}});
export async function POST(request){
  const denied=cautionApiKeyError(request);
  if(denied)return json({error:'ログイン情報の共有認証を確認してください。'},denied);
  try{
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''))return json({error:'JSON データを送信してください。'},400);
    if(Number(request.headers.get('content-length') || 0)>16000)return json({error:'送信データが大きすぎます。'},413);
    const text=await request.text();if(text.length>16000)return json({error:'送信データが大きすぎます。'},413);
    let input;try{input=JSON.parse(text);}catch{return json({error:'JSON データが不正です。'},400);}
    if(input?.action==='save')return json(await saveBusinessToken(input));
    if(input?.action==='read')return json(await readBusinessToken(input.account));
    return json({error:'操作が不正です。'},400);
  }catch(error){return json({error:error instanceof BusinessAuthError?error.message:'ログイン情報の共有に失敗しました。'},error instanceof BusinessAuthError?error.status:503);}
}
