// Peças usadas por todas as rotas. As chaves ficam só na Vercel, nunca aqui: o repositório é público.
import { createHmac, timingSafeEqual } from 'node:crypto';
export const LOGIN = process.env.NEON_AUTH_BASE_URL || 'https://ep-long-shape-bnre5yq0.neonauth.c-10.us-east-2.aws.neon.tech/neondb/auth';
let cx;
export async function q(texto, valores = []) {
  if (globalThis.__banco) return globalThis.__banco(texto, valores); // só nos testes do computador
  if (!cx) { const { neon } = await import('@neondatabase/serverless'); cx = neon(process.env.DATABASE_URL); }
  return cx.query(texto, valores);
}
export const ler = v => { if (typeof v != 'string') return v; try { return JSON.parse(v); } catch { return v; } };
export const email = v => { const e = String(v ?? '').trim().toLowerCase(); return e.length <= 120 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(e) ? e : null; };
export const texto = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
export const dono = async () => ler((await q("select valor from ajustes where chave = 'dono'"))[0]?.valor) || null;

// Sessão: e-mail e validade assinados. A chave da assinatura nasce da senha do banco.
const DIAS = 30, chave = () => { const s = process.env.DATABASE_URL; if (!s) throw new Error('sem DATABASE_URL'); return createHmac('sha256', s).update('studio-create:sessao:1').digest(); };
const assina = t => createHmac('sha256', chave()).update(t).digest('base64url');
export const sela = t => assina('selo:' + t);
export const confere = (x, y) => { const a = Buffer.from(x), b = Buffer.from(y); return a.length == b.length && timingSafeEqual(a, b); };
export const biscoito = (e, dias = DIAS) => { const t = Buffer.from(JSON.stringify([e, Date.now() + dias * 864e5])).toString('base64url'); return `sc=${t}.${assina(t)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${dias * 86400}`; };
export const SAIR = 'sc=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
export function quem(req) {
  const m = /(?:^|;\s*)sc=([\w-]+)\.([\w-]+)/.exec(req.headers.cookie || ''); if (!m) return null;
  if (!confere(m[2], assina(m[1]))) return null;
  try { const [e, ate] = JSON.parse(Buffer.from(m[1], 'base64url')); return Date.now() < ate ? e : null; } catch { return null; }
}
export class Aviso extends Error { constructor(n, t) { super(t); this.n = n; } }
export const rota = f => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method != 'GET') { // pedido que muda algo só vale se vier do próprio site
      if (req.method != 'POST') throw new Aviso(405, 'Pedido não aceito');
      let h; try { h = new URL(req.headers.origin).host; } catch {}
      if (h != req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) throw new Aviso(403, 'Pedido não aceito');
    }
    res.status(200).json(await f(req, res) ?? { ok: true });
  } catch (e) {
    if (!(e instanceof Aviso)) console.error(e.message);
    res.status(e instanceof Aviso ? e.n : 500).json({ erro: e instanceof Aviso ? e.message : 'Algo deu errado aqui. Tente de novo em um minuto' });
  }
};
