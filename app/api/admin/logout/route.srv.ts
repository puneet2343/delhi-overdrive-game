import { COOKIE, json } from '@/server/auth';

export async function POST() {
  const res = json({ ok: true });
  res.headers.set('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  return res;
}
