import pg from 'pg';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';

export class RedeliveryError extends Error {
  constructor(message,status=400) {super(message);this.status=status;}
}
const fail = (message,status) => {throw new RedeliveryError(message,status);};
export function validRedeliveryDay(value) {
  return typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
}
const integer = (value,max=1000000) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const timestamp = value => value === null || typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
export function redeliverySearchRange(source) {
  const {date}=source || {};
  if(!validRedeliveryDay(date))fail('対象日が不正です。');
  const startTime=source.startTime ?? `${date} 00:00:00`,endTime=source.endTime ?? `${date} 23:59:59`;
  const valid=value=>typeof value==='string' && /^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value.replace(' ','T')+'Z')) && new Date(value.replace(' ','T')+'Z').toISOString().slice(0,19).replace('T',' ')===value;
  if(!valid(startTime) || !valid(endTime) || startTime>endTime || startTime.slice(0,10)!==date)fail('検索期間が不正です。');
  return {date,startTime,endTime};
}
function batchSearchRange(batch,date) {
  return redeliverySearchRange({date,
    startTime:batch.summary?.startTime,endTime:batch.summary?.endTime});
}
export function validateRedeliveryInput(input) {
  if (!input || typeof input !== 'object' || !validRedeliveryDay(input.date)) fail('対象日が不正です。');
  const {action}=input,range=redeliverySearchRange(input);
  if(input.kind!=='check')fail('check 用のプラグインに更新してください。',409);
  if (action === 'begin') return {action,...range,kind:'check'};
  if (!['heartbeat','chunk','commit','abort'].includes(action) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.batchId || '') ||
      !/^[a-f0-9]{64}$/.test(input.token || '')) fail('同期情報が不正です。');
  const base = {action,...range,kind:'check',batchId:input.batchId,token:input.token};
  if (action === 'chunk') {
    if (!integer(input.index,10000) || !Array.isArray(input.rows) || input.rows.length < 1 || input.rows.length > 100) fail('送信する明細が不正です。');
    const seen = new Set();
    const rows = input.rows.map(row => {
      if (!row || typeof row.hawbNo !== 'string' || seen.has(row.hawbNo) ||
          typeof row.company !== 'string' || row.company.length > 200 ||
          typeof row.status !== 'string' || !/^(?:-?\d{1,3})?$/.test(row.status) ||
          !timestamp(row.scheduledStart) || !timestamp(row.scheduledEnd) || !timestamp(row.statusAt) ||
          !['pending','failed'].includes(row.checkCategory) ||
          !['track','unavailable'].includes(row.statusTimeSource) ||
          (row.statusTimeSource === 'track') !== (row.statusAt !== null)) fail('明細の形式が不正です。');
      seen.add(row.hawbNo);
      return {hawbNo:row.hawbNo,company:row.company,scheduledStart:row.scheduledStart,
        scheduledEnd:row.scheduledEnd,status:row.status,statusAt:row.statusAt,statusTimeSource:row.statusTimeSource,checkCategory:row.checkCategory};
    });
    return {...base,index:input.index,rows};
  }
  if (action === 'commit') {
    if (!integer(input.total) || !integer(input.pages,10000) || input.pages < 1 || !integer(input.chunks,10000)) fail('完了件数が不正です。');
    let appointmentCounts;
    if(input.appointmentCounts!==undefined){
      if(!Array.isArray(input.appointmentCounts) || input.appointmentCounts.length>10000)fail('Appointment counts are invalid.');
      const seen=new Set();
      appointmentCounts=input.appointmentCounts.map(row=>{
        if(!row || typeof row.company!=='string' || row.company.length>200 || seen.has(row.company) || !integer(row.total))fail('Appointment counts are invalid.');
        seen.add(row.company);return {company:row.company,total:row.total};
      });
      const total=appointmentCounts.reduce((sum,row)=>sum+row.total,0);
      if(!integer(total) || total<input.total)fail('Appointment counts are inconsistent.');
    }
    return {...base,total:input.total,pages:input.pages,chunks:input.chunks,...(appointmentCounts && {appointmentCounts})};
  }
  return base;
}
async function database() {
  const connectionString = process.env.CAUTION_REDELIVERY_DATABASE_URL || process.env.NETLIFY_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) fail('データベースが設定されていません。',503);
  const client = new pg.Client({connectionString,connectionTimeoutMillis:12000,query_timeout:20000});
  await client.connect();return client;
}
const hash = value => createHash('sha256').update(value).digest('hex');
async function claimOwner(client,input) {
  const {rows:[day]} = await client.query('SELECT * FROM caution_redelivery_days WHERE day=$1 FOR UPDATE',[input.date]);
  const {rows:[batch]} = await client.query('SELECT * FROM caution_redelivery_batches WHERE id=$1 AND day=$2',[input.batchId,input.date]);
  if (!batch || !timingSafeEqual(Buffer.from(batch.token_hash),Buffer.from(hash(input.token)))) fail('同期の認証情報が一致しません。',403);
  const requested=redeliverySearchRange(input),stored=batchSearchRange(batch,input.date);
  if(batch.summary?.kind!=='check')fail('同期対象が check データではありません。',409);
  if(requested.startTime!==stored.startTime || requested.endTime!==stored.endTime)fail('同期対象の検索期間が一致しません。',409);
  if (input.action === 'commit' && batch.status === 'complete') return {day,batch,completed:true};
  if (day?.active_batch !== batch.id || batch.status !== 'uploading' || new Date(day.lease_until).getTime() <= Date.now()) fail('同期の有効期限が切れました。再取得してください。',409);
  return {day,batch,completed:false};
}
export async function mutateRedelivery(input) {
  input=validateRedeliveryInput(input);
  const client = await database();
  try {
    await client.query('BEGIN');
    let response;
    if (input.action === 'begin') {
      await client.query('INSERT INTO caution_redelivery_days(day) VALUES($1) ON CONFLICT DO NOTHING',[input.date]);
      const {rows:[day]} = await client.query('SELECT * FROM caution_redelivery_days WHERE day=$1 FOR UPDATE',[input.date]);
      if (day.active_batch && new Date(day.lease_until).getTime() > Date.now()) fail('他のメンバーが取得・共有中です。完了後に同期されます。',409);
      if (day.active_batch) await client.query("UPDATE caution_redelivery_batches SET status='failed',finished_at=now() WHERE id=$1 AND status='uploading'",[day.active_batch]);
      const batchId = randomUUID(), token = randomBytes(32).toString('hex');
      await client.query("INSERT INTO caution_redelivery_batches(id,day,token_hash,status,summary) VALUES($1,$2,$3,'uploading',$4::jsonb)",[batchId,input.date,hash(token),JSON.stringify({kind:'check',startTime:input.startTime,endTime:input.endTime})]);
      await client.query("UPDATE caution_redelivery_days SET active_batch=$2,lease_until=now()+interval '10 minutes' WHERE day=$1",[input.date,batchId]);
      response = {batchId,token,kind:'check',date:input.date,startTime:input.startTime,endTime:input.endTime};
    } else {
      const owner = await claimOwner(client,input);
      if (owner.completed) response = {ok:true,batchId:input.batchId};
      else if (input.action === 'abort') {
        await client.query("UPDATE caution_redelivery_batches SET status='failed',finished_at=now() WHERE id=$1",[input.batchId]);
        await client.query('UPDATE caution_redelivery_days SET active_batch=NULL,lease_until=NULL WHERE day=$1',[input.date]);
        await client.query('DELETE FROM caution_redelivery_orders WHERE batch_id=$1',[input.batchId]);
        await client.query('DELETE FROM caution_redelivery_chunks WHERE batch_id=$1',[input.batchId]);
        response = {ok:true};
      } else if (input.action === 'heartbeat') response = {ok:true};
      else if (input.action === 'chunk') {
        const digest = hash(JSON.stringify(input.rows));
        const {rows:[previous]} = await client.query('SELECT digest FROM caution_redelivery_chunks WHERE batch_id=$1 AND chunk_index=$2',[input.batchId,input.index]);
        if (previous && previous.digest !== digest) fail('同じ送信番号の内容が変わりました。再取得してください。',409);
        if (!previous) {
          await client.query(`INSERT INTO caution_redelivery_orders(batch_id,hawb_no,company,scheduled_start,scheduled_end,status,status_at,status_time_source,check_category)
            SELECT $1,item."hawbNo",item.company,item."scheduledStart"::timestamptz,item."scheduledEnd"::timestamptz,item.status,item."statusAt"::timestamptz,item."statusTimeSource",item."checkCategory"
            FROM jsonb_to_recordset($2::jsonb) AS item("hawbNo" text,company text,"scheduledStart" text,"scheduledEnd" text,status text,"statusAt" text,"statusTimeSource" text,"checkCategory" text)`,[input.batchId,JSON.stringify(input.rows)]);
          await client.query('INSERT INTO caution_redelivery_chunks(batch_id,chunk_index,digest,row_count) VALUES($1,$2,$3,$4)',[input.batchId,input.index,digest,input.rows.length]);
        }
        response = {ok:true};
      } else if (input.action === 'commit') {
        const {rows:[counts]} = await client.query(`SELECT
          (SELECT count(*)::int FROM caution_redelivery_orders WHERE batch_id=$1) AS total,
          count(*)::int AS chunks,min(chunk_index) AS first,max(chunk_index) AS last,
          coalesce(sum(row_count),0)::int AS uploaded
          FROM caution_redelivery_chunks WHERE batch_id=$1`,[input.batchId]);
        if (counts.total !== input.total || counts.uploaded !== input.total || counts.chunks !== input.chunks ||
            (input.chunks > 0 && (counts.first !== 0 || counts.last !== input.chunks-1))) fail('全件の送信を確認できません。再取得してください。',409);
        const {rows:aggregates} = await client.query('SELECT check_category,company,status,count(*)::int AS count FROM caution_redelivery_orders WHERE batch_id=$1 GROUP BY check_category,company,status ORDER BY check_category,company,status',[input.batchId]);
        function groups(category){
          const grouped=new Map();
          for(const row of aggregates.filter(row=>row.check_category===category)){
            if(!grouped.has(row.company))grouped.set(row.company,{name:row.company || '未所属',company:row.company,total:0,statuses:[]});
            const group=grouped.get(row.company);group.total+=row.count;group.statuses.push({status:row.status,count:row.count});
          }
          return [...grouped.values()];
        }
        const pending=groups('pending'),failed=groups('failed');
        let appointmentTotal;
        if(input.appointmentCounts){
          const counts=new Map(input.appointmentCounts.map(row=>[row.company,row.total]));
          const uploaded=new Map();
          for(const row of aggregates)uploaded.set(row.company,(uploaded.get(row.company) || 0)+row.count);
          for(const [company,count] of uploaded)if((counts.get(company) || 0)<count)fail('Appointment counts are inconsistent.');
          for(const group of pending)group.appointmentTotal=counts.get(group.company) || 0;
          appointmentTotal=input.appointmentCounts.reduce((sum,row)=>sum+row.total,0);
        }
        const summary={...(appointmentTotal!==undefined && {appointmentTotal}),kind:'check',startTime:input.startTime,endTime:input.endTime,groups:pending,failedGroups:failed,
          pendingTotal:pending.reduce((sum,group)=>sum+group.total,0),failedTotal:failed.reduce((sum,group)=>sum+group.total,0)};
        await client.query("UPDATE caution_redelivery_batches SET status='complete',finished_at=now(),total=$2,pages=$3,summary=$4::jsonb WHERE id=$1",[input.batchId,input.total,input.pages,JSON.stringify(summary)]);
        await client.query('UPDATE caution_redelivery_days SET current_batch=$2,active_batch=NULL,lease_until=NULL WHERE day=$1',[input.date,input.batchId]);
        // Replace only this exact period, preserving other periods of the same day.
        await client.query(`DELETE FROM caution_redelivery_batches WHERE day=$1 AND id<>$2
          AND coalesce(summary->>'startTime',day::text || ' 00:00:00')=$3
          AND coalesce(summary->>'endTime',day::text || ' 23:59:59')=$4`,[input.date,input.batchId,input.startTime,input.endTime]);
        response = {ok:true,batchId:input.batchId};
      }
      if (!owner.completed && ['chunk','heartbeat'].includes(input.action)) {
        await client.query("UPDATE caution_redelivery_days SET lease_until=now()+interval '10 minutes' WHERE day=$1",[input.date]);
      }
    }
    await client.query('COMMIT');return response;
  } catch (error) {
    await client.query('ROLLBACK').catch(()=>{});
    if (error.code === '23505') throw new RedeliveryError('明細に重複があります。再取得してください。',409);
    throw error;
  } finally {await client.end();}
}
export async function readRedelivery(date,search={}) {
  const range=redeliverySearchRange({date,...search});
  const client = await database();
  try {
    const {rows:[row]} = await client.query(`SELECT d.active_batch,d.lease_until,b.id,b.started_at,b.finished_at,b.total,b.pages,b.summary
      FROM caution_redelivery_days d LEFT JOIN LATERAL (
        SELECT * FROM caution_redelivery_batches stored WHERE stored.day=d.day AND stored.status='complete' AND stored.summary->>'kind'='check'
        AND coalesce(stored.summary->>'startTime',stored.day::text || ' 00:00:00')=$2
        AND coalesce(stored.summary->>'endTime',stored.day::text || ' 23:59:59')=$3
        ORDER BY stored.finished_at DESC LIMIT 1
      ) b ON true WHERE d.day=$1`,[date,range.startTime,range.endTime]);
    return {
      rangeSupport:true,checkSupport:true,
      snapshot:row?.id ? {batchId:row.id,...range,kind:'check',appointmentTotal:row.summary.appointmentTotal,total:row.summary.pendingTotal,recordTotal:row.total,pages:row.pages,groups:row.summary.groups,failedGroups:row.summary.failedGroups,failedTotal:row.summary.failedTotal,fetchedAt:row.finished_at,startedAt:row.started_at} : null,
      refresh:{running:Boolean(row?.active_batch && new Date(row.lease_until).getTime()>Date.now())}
    };
  } finally {await client.end();}
}

export async function readRedeliveryOrders(date,search={}) {
  const range=redeliverySearchRange({date,...search});
  const {company,batchId}=search;
  if(typeof company!=='string' || company.length>200 || typeof batchId!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(batchId))fail('Invalid detail selection.');
  const client=await database();
  try{
    const {rows:[row]}=await client.query(`SELECT b.id,
      coalesce(jsonb_agg(o.hawb_no ORDER BY o.hawb_no) FILTER (WHERE o.hawb_no IS NOT NULL),'[]'::jsonb) AS "hawbNos"
      FROM caution_redelivery_batches b LEFT JOIN caution_redelivery_orders o
        ON o.batch_id=b.id AND o.company=$5 AND o.check_category='pending'
      WHERE b.day=$1 AND b.status='complete' AND b.summary->>'kind'='check'
        AND b.summary->>'startTime'=$2 AND b.summary->>'endTime'=$3 AND b.id=$4
      GROUP BY b.id`,[date,range.startTime,range.endTime,batchId,company]);
    if(!row)fail('Shared data changed. Please refresh CHECK.',409);
    return {batchId:row.id,company,hawbNos:row.hawbNos};
  }finally{await client.end();}
}
