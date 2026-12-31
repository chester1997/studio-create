// Entrar com código por e-mail. Só recebe código quem é aluno ou o dono, e a resposta é igual para todos.
import { q, rota, email, dono, biscoito, SAIR, LOGIN, Aviso } from './_base.js';
const pede = (caminho, corpo, req) => fetch(LOGIN + caminho, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://' + req.headers.host }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(9000) });
const conhece = async e => e == await dono() || (await q('select 1 as um from alunos where email = $1', [e])).length > 0;
const ultimo = new Map();
export default rota(async (req, res) => {
  if (req.method != 'POST') throw new Aviso(405, 'Pedido não aceito');
  const c = req.body || {};
  if (c.acao == 'sair') { res.setHeader('Set-Cookie', SAIR); return; }
  const e = email(c.email); if (!e) throw new Aviso(400, 'Confira o e-mail digitado');
  if (c.acao == 'codigo') {
    if (Date.now() - (ultimo.get(e) || 0) < 45e3) throw new Aviso(429, 'Espere um minuto para pedir outro código');
    if (ultimo.size > 5000) ultimo.clear(); ultimo.set(e, Date.now());
    if (await conhece(e)) { const r = await pede('/email-otp/send-verification-otp', { email: e, type: 'sign-in' }, req); if (!r.ok) { ultimo.delete(e); console.error('codigo', r.status); throw new Aviso(502, 'O código não saiu. Tente de novo em um minuto'); } }
    return;
  }
  if (c.acao == 'entrar') {
    const otp = String(c.codigo ?? '').replace(/\s/g, ''); if (!/^\d{4,8}$/.test(otp)) throw new Aviso(400, 'O código tem só números');
    if (await conhece(e)) { const r = await pede('/sign-in/email-otp', { email: e, otp }, req), d = r.ok ? await r.json().catch(() => null) : null; if (d?.user?.email?.toLowerCase() == e) { res.setHeader('Set-Cookie', biscoito(e)); return; } }
    throw new Aviso(401, 'Código errado ou vencido');
  }
  throw new Aviso(400, 'Pedido não aceito');
});
