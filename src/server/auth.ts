/* Admin login. The user name and a scrypt hash of the password are in the environment (ADMIN_USER, ADMIN_PASS_HASH as
   "salt:hash" in hex), never in this public repository. A signed cookie keeps you logged in for 7 days; changing the
   password or ADMIN_SECRET logs everyone out. */
import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'do_admin';
export const DAYS = 7;

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export function checkLogin(user: string, pass: string) {
  const { ADMIN_USER, ADMIN_PASS_HASH } = process.env;
  const [salt, hash] = (ADMIN_PASS_HASH ?? '').split(':');
  if (!ADMIN_USER || !salt || !hash) throw new Error('admin login is not configured');
  const passOk = same(scryptSync(pass, Buffer.from(salt, 'hex'), 64).toString('hex'), hash);
  const userOk = same(user.trim().toLowerCase(), ADMIN_USER.toLowerCase());
  return passOk && userOk;
}

function sign(exp: string) {
  const { ADMIN_SECRET, ADMIN_PASS_HASH } = process.env;
  if (!ADMIN_SECRET || !ADMIN_PASS_HASH) throw new Error('admin login is not configured');
  return createHmac('sha256', ADMIN_SECRET + ADMIN_PASS_HASH).update(exp).digest('hex');
}
export function makeToken() {
  const exp = String(Date.now() + DAYS * 86400_000);
  return `${exp}.${sign(exp)}`;
}
export function isAdmin(req: Request) {
  const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];
  const [exp, sig] = (token ?? '').split('.');
  try { return !!exp && !!sig && same(sig, sign(exp)) && Number(exp) > Date.now(); } catch { return false; }
}

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** wraps an admin route: 401 unless logged in */
export function admin<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    if (!isAdmin(req)) return json({ error: 'login' }, 401);
    try { return await fn(req, ctx); } catch (e) { console.error(e); return json({ error: 'server' }, 500); }
  };
}
