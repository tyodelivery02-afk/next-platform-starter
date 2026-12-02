import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBusinessToken,businessAuthKey,encryptBusinessToken,decryptBusinessToken,verifyBusinessToken} from '../lib/caution-business-auth.mjs';
const current=Date.parse('2026-12-02T00:00:00Z');
const token=(account='A',overrides={})=>[{alg:'HS256'},{iss:'security',aud:'security-all',user_name:account,iat:Math.floor(current/1000)-10,exp:Math.floor(current/1000)+86400,tokenVersion:100,...overrides}]
  .map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')+'.signature';
test('account and expiry claims are checked, and accounts cannot be relabeled',()=>{
  assert.equal(parseBusinessToken(token('A'),'A',current).account,'A');
  assert.throws(()=>parseBusinessToken(token('A'),'B',current));
  assert.throws(()=>parseBusinessToken(token('A',{exp:Math.floor(current/1000)-1}),'A',current));
  assert.throws(()=>parseBusinessToken(token('A',{aud:'other'}),'A',current));
});
test('encrypted tokens use random nonces and are cryptographically bound to their account',()=>{
  const key=businessAuthKey('postgresql://user:server-password@localhost/db'),plain=token('A');
  const first=encryptBusinessToken(plain,'A',key),second=encryptBusinessToken(plain,'A',key);
  assert.notEqual(first,second);assert.ok(!first.includes(plain));assert.equal(decryptBusinessToken(first,'A',key),plain);
  assert.throws(()=>decryptBusinessToken(first,'B',key));
  assert.throws(()=>decryptBusinessToken(first,'A',businessAuthKey('postgresql://user:another-password@localhost/db')));
});
test('server confirms tokens with a read-only one-order request instead of trusting decoded JWT claims',async()=>{
  let calls=0;
  await verifyBusinessToken(token('A'),async(url,options)=>{
    calls++;assert.ok(url.endsWith('/administrator/order/list'));assert.equal(JSON.parse(options.body).data.pageSize,1);
    assert.ok(options.headers.Authorization.startsWith('Bearer '));
    return {ok:true,status:200,json:async()=>({errcode:0,result:{orderVos:[]}})};
  });
  assert.equal(calls,1);
  await assert.rejects(verifyBusinessToken(token('A'),async()=>({ok:false,status:401})),error=>error.status===403);
  await assert.rejects(verifyBusinessToken(token('A'),async()=>({ok:true,status:200,json:async()=>({errcode:1})})),error=>error.status===503);
});
