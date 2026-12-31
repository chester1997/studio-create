// Cartão pela SyncPay. O número é trocado por um código de uso único no navegador do comprador e nunca passa por aqui.
// Regra dela: a cobrança não tem trava contra repetição. Por isso cada venda só pode ter UMA cobrança em andamento.
import { createHmac } from 'node:crypto';
import { q, ler, confere } from './_base.js';
import { aplica, venda } from './_pix.js';
const E = process.env, BASE = () => E.SYNCPAY_URL || 'https://api.syncpayments.com.br', MIN = 100;
export const ligadoCartao = () => !!(E.SYNCPAY_CLIENT_ID && E.SYNCPAY_CLIENT_SECRET && /^pk_live_/.test(E.SYNCPAY_PUBLIC_KEY || '') && E.SYNCPAY_WEBHOOK_SECRET);
export const serveCartao = p => !!p.cartao && p.preco >= MIN && ligadoCartao();
export const campos = () => ({ chave: E.SYNCPAY_PUBLIC_KEY, troca: BASE() + '/api/public/v1/card-tokens' });
export const cpf = x => { const s = String(x ?? '').replace(/\D/g, ''); if (s.length != 11 || /^(\d)\1+$/.test(s)) return null; for (const n of [9, 10]) { let t = 0; for (let i = 0; i < n; i++) t += s[i] * (n + 1 - i); if ((t * 10) % 11 % 10 != s[n]) return null; } return s; };
const NOME = (id, n) => `Studio Create, pedido ${id}-${n}`; // n = número da tentativa: aviso atrasado de uma recusa não solta a cobrança nova

let passe = null, pedindo = null; // vale 1 hora; pede outro 2 minutos antes de vencer
const entra = () => passe && passe.ate > Date.now() ? Promise.resolve(passe.t) : pedindo ||= novoPasse().finally(() => { pedindo = null; }); // pedidos juntos dividem a mesma chave
async function novoPasse() {
  const r = await fetch(BASE() + '/api/partner/v1/auth-token', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ client_id: E.SYNCPAY_CLIENT_ID, client_secret: E.SYNCPAY_CLIENT_SECRET }), signal: AbortSignal.timeout(6000) });
  const d = await r.json().catch(() => null); if (!r.ok || !d?.access_token) { console.error('syncpay chave', r.status, String(d?.error || d?.message || '').slice(0, 160)); return null; }
  passe = { t: d.access_token, ate: Date.now() + (Number(d.expires_in) || 3600) * 1000 - 12e4 }; return passe.t;
}
const pede = (t, caminho, corpo, ms) => fetch(BASE() + caminho, { method: corpo ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + t, accept: 'application/json', 'content-type': 'application/json' }, body: corpo && JSON.stringify(corpo), signal: AbortSignal.timeout(ms) });
const solta = (id, n) => q("update vendas set pix = $1 where id = $2 and situacao = 'espera'", [JSON.stringify({ livre: '1', n, recusa: 1 }), id]);
export const estado = v => ler(v.pix) || {};

// Responde: 'enviada' (esperar a confirmação), 'recusada' (nada cobrado), 'fora' (nada cobrado), 'ocupada', 'chega'
export async function cobra(v, c) {
  const n = (estado(v).n || 0) + 1; if (n > 5) return 'chega';
  const t = await entra().catch(e => (console.error('syncpay chave', e.name), null)); if (!t) return 'fora';
  const vez = await q("update vendas set pix = $1, conferida = null, transacao = null where id = $2 and situacao = 'espera' and (pix is null or pix->>'livre' = '1') returning id", [JSON.stringify({ n, em: Date.now() }), v.id]);
  if (!vez.length) return 'ocupada';
  let r, d;
  try {
    r = await pede(t, '/api/partner/v1/credit-card', { amount: v.valor / 100, installments: 1, description: NOME(v.id, n), card: { token: c.token }, client: { name: v.nome, email: v.email, document: { type: 'cpf', number: c.cpf } }, device: { ip: c.ip, user_agent: c.navegador, page_url: `https://${c.site}/comprar/`, metadata: { pedido: String(v.id), produto: String(v.produto) } } }, 22e3);
    d = await r.json().catch(() => null);
  } catch (e) { console.error('cobrar', e.name, 'venda', v.id); return 'enviada'; } // sem resposta: pode ter cobrado, só o aviso dela decide
  if (r.ok) { const id = d?.data?.transaction_id ?? d?.transaction_id; if (id) await q('update vendas set transacao = $1 where id = $2', [String(id).toLowerCase(), v.id]); else console.error('cobrar sem número, venda', v.id); return 'enviada'; }
  console.error('cobrar', r.status, 'venda', v.id, String(d?.code || d?.message || '').slice(0, 160));
  if (r.status >= 500) return 'enviada';
  if (r.status == 401) passe = null;
  await solta(v.id, n);
  return r.status == 422 || /ANTI_FRAUD/.test(JSON.stringify(d || '')) ? 'recusada' : 'fora';
}
const NAO = ['failed', 'refused', 'three_ds_failed'], DEVOLVE = ['refunding', 'refunded', 'chargeback', 'med'];
async function anota(v, x) {
  if (x.payment_method != 'credit_card') return v.situacao;
  if (x.status == 'completed') return Math.round(Number(x.amount) * 100) >= v.valor ? aplica(v, 'paid') : (console.error('valor menor, venda', v.id), v.situacao);
  const atual = v.transacao == String(x.reference_id).toLowerCase(); if (!atual) return v.situacao; // tentativa velha não mexe na nova
  if (NAO.includes(x.status) && v.situacao == 'espera' && estado(v).em) await solta(v.id, estado(v).n || 1);
  if (DEVOLVE.includes(x.status)) return aplica(v, 'canceled');
  return v.situacao;
}
// Rede de segurança: a SyncPay só aceita 5 consultas por compra em 30 dias. Usa no máximo 4, com 1 minuto entre elas.
export async function verificaCartao(v) {
  const c = estado(v), k = c.k || 0; if (!v?.transacao || !ligadoCartao() || k >= 4) return { situacao: v?.situacao, consultou: false };
  const agora = Date.now(), vez = await q('update vendas set conferida = $1 where id = $2 and (conferida is null or conferida < $3) returning id', [new Date(agora).toISOString(), v.id, new Date(agora - 65e3).toISOString()]);
  if (!vez.length) return { situacao: v.situacao, consultou: false };
  if (v.situacao == 'espera' && c.em) { c.k = k + 1; await q("update vendas set pix = $1 where id = $2 and situacao = 'espera'", [JSON.stringify(c), v.id]); }
  try {
    const t = await entra(), r = t && await pede(t, '/api/partner/v2/transactions/' + encodeURIComponent(v.transacao), null, 6000), x = r?.ok ? (await r.json()).data?.transaction : null;
    if (x && String(x.reference_id).toLowerCase() == v.transacao) return { situacao: await anota({ ...v, pix: c }, x), consultou: true, status: x.status };
    console.error('consulta cartao', r?.status, 'venda', v.id);
  } catch (e) { console.error('consulta cartao', e.name, 'venda', v.id); }
  return { situacao: v.situacao, consultou: false };
}
export function assinado(cab, cru) {
  const m = /^t=(\d{9,12}),\s*v1=([0-9a-f]{64})$/.exec(cab || ''); if (!m || !E.SYNCPAY_WEBHOOK_SECRET || Math.abs(Date.now() / 1000 - m[1]) > 300) return false;
  return confere(m[2], createHmac('sha256', E.SYNCPAY_WEBHOOK_SECRET).update(m[1] + '.' + cru).digest('hex'));
}
// Devolve false só quando a compra foi paga e ainda não achei de quem é: a SyncPay tenta de novo.
export async function recebe(x) {
  if (x?.payment_method != 'credit_card' || !x.reference_id) return true; // PIX e outras vendas da mesma conta não são daqui
  const id = String(x.reference_id).toLowerCase(), m = /^Studio Create, pedido (\d{1,12})-(\d)$/.exec(String(x.description ?? ''));
  const l = (await q('select id from vendas where transacao = $1', [id]))[0], v = l ? await venda(l.id) : m && await venda(Number(m[1]));
  if (!v || v.meio != 'cartao') return x.status != 'completed' || x.description != null;
  if (!l && x.status != 'completed' && Number(m[2]) != estado(v).n) return true;
  if (!l && !v.transacao) { await q('update vendas set transacao = $1 where id = $2 and transacao is null', [id, v.id]); v.transacao = id; }
  const s = await anota(v, x); return x.status != 'completed' || ['paga', 'devolvida'].includes(s) || Math.round(Number(x.amount) * 100) < v.valor;
}
