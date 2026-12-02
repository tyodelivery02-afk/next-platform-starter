import pg from 'pg';
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';

export class BusinessAuthError extends Error{
  constructor(message,status=400){super(message);this.status=status;}
}
const fail=(message,status)=>{throw new BusinessAuthError(message,status);};
export function parseBusinessToken(token,account,now=Date.now()){
  try{
    if(typeof token!=='string' || token.length>12000 || /\s/.test(token))throw Error();
    const parts=token.split('.');if(parts.length!==3)throw Error();
    const header=JSON.parse(Buffer.from(parts[0],'base64url')),claims=JSON.parse(Buffer.from(parts[1],'base64url'));
    if(header.alg!=='HS256' || claims.iss!=='security' || claims.aud!=='security-all' || typeof claims.user_name!=='string' || !claims.user_name.trim() || claims.user_name.length>200 || /[\r\n]/.test(claims.user_name) ||
      claims.user_name!==account || !Number.isSafeInteger(claims.tokenVersion) || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.exp<=claims.iat || claims.exp*1000<=now)throw Error();
    return {account,tokenVersion:claims.tokenVersion,issuedAt:claims.iat,expiresAt:claims.exp};
  }catch{fail('ログイン情報が不正、または有効期限切れです。');}
}
export function businessAuthKey(connectionString){
  try{
    const password=decodeURIComponent(new URL(connectionString).password);
    if(!password)throw Error();
    return createHash('sha256').update('caution-business-auth-v1\0').update(password).digest();
  }catch{fail('ログイン情報の保存設定を確認してください。',503);}
}
export function encryptBusinessToken(token,account,key){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(account));
  const encrypted=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
}
export function decryptBusinessToken(value,account,key){
  const bytes=Buffer.from(value,'base64'),decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(account));decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
async function database(){
  const connectionString=process.env.NETLIFY_DATABASE_URL || process.env.DATABASE_URL;
  const key=businessAuthKey(connectionString);
  const client=new pg.Client({connectionString,connectionTimeoutMillis:12000,query_timeout:15000});
  await client.connect();return {client,key};
}
export async function verifyBusinessToken(token,fetcher=fetch){
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let response;
  try{
    response=await fetcher('https://www.console.espoirer.com/prod/api/administrator/order/list',{
      method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({data:{pageSize:1,pageNum:1,searchTimeType:'reDeliveryRegisterTime',keywordMap:{},sortBy:'createTime',sortOrder:1,belongTos:[],orderStatus:[],isReDelivery:false,reDeliveryRegisterStartTime:`${day} 00:00:00`,reDeliveryRegisterEndTime:`${day} 23:59:59`}}),
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  }catch{fail('業務サイトの認証を確認できませんでした。',503);}
  if(response.status===401 || response.status===403)fail('このログイン情報は無効です。サイトで再ログインしてください。',403);
  if(!response.ok)fail('業務サイトの認証を確認できませんでした。',503);
  const body=await response.json().catch(()=>null);
  if(body?.errcode!==0 || !Array.isArray(body.result?.orderVos))fail('業務サイトの認証応答を確認できませんでした。',503);
}
export async function saveBusinessToken({account,token}){
  const info=parseBusinessToken(token,account);
  // Decode alone never establishes authenticity: confirm it with the business API.
  await verifyBusinessToken(token);
  const {client,key}=await database();
  try{
    await client.query(`INSERT INTO caution_business_auth_tokens AS stored
      (account,token_ciphertext,token_version,issued_at,expires_at) VALUES($1,$2,$3,$4,to_timestamp($5))
      ON CONFLICT(account) DO UPDATE SET token_ciphertext=EXCLUDED.token_ciphertext,
        token_version=EXCLUDED.token_version,issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,updated_at=now()
      WHERE EXCLUDED.token_version>stored.token_version
        OR (EXCLUDED.token_version=stored.token_version AND EXCLUDED.issued_at>=stored.issued_at)`,
      [account,encryptBusinessToken(token,account,key),info.tokenVersion,info.issuedAt,info.expiresAt]);
    return {account,ok:true};
  }finally{await client.end();}
}
export async function readBusinessToken(account){
  if(typeof account!=='string' || !account.trim() || account.length>200 || /[\r\n]/.test(account))fail('アカウントが不正です。');
  const {client,key}=await database();
  try{
    const {rows:[row]}=await client.query('SELECT token_ciphertext FROM caution_business_auth_tokens WHERE account=$1 AND expires_at>now()',[account]);
    if(!row)return {account,token:null};
    let token;
    try{token=decryptBusinessToken(row.token_ciphertext,account,key);parseBusinessToken(token,account);}
    catch{fail('保存済みのログイン情報を更新してください。',409);}
    return {account,token};
  }finally{await client.end();}
}
