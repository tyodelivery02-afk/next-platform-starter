import {timingSafeEqual} from 'node:crypto';
export function redeliveryApiKeyError(request) {
  const key=process.env.CAUTION_REDELIVERY_API_KEY;
  if(!/^[a-f0-9]{64}$/.test(key || ''))return 503;
  const supplied=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  return supplied && timingSafeEqual(Buffer.from(supplied),Buffer.from(key)) ? null : 401;
}
