import { COOKIE, DAYS, checkLogin, json, makeToken } from '@/server/auth';
import { allow, where } from '@/server/db';

export async function POST(req: Request) {
  try {
    if (!(await allow(`login:${where(req.headers).ip}`, 8, 900))) return json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
    const b = await req.json().catch(() => null) as { user?: unknown; pass?: unknown } | null;
    if (typeof b?.user !== 'string' || typeof b.pass !== 'string' || b.pass.length > 200 || !checkLogin(b.user, b.pass)) return json({ error: 'Wrong user name or password.' }, 401);
    const res = json({ ok: true });
    res.headers.set('set-cookie', `${COOKIE}=${makeToken()}; Path=/; HttpOnly;${process.env.VERCEL ? ' Secure;' : ''} SameSite=Strict; Max-Age=${DAYS * 86400}`);
    return res;
  } catch (e) { console.error(e); return json({ error: 'Server problem. Try again.' }, 500); }
}
