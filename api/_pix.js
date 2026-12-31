// Conversa com a PushinPay. Regra dela: consultar a mesma compra no máximo 1 vez por minuto, ou a conta pode ser bloqueada.
import { q, sela, confere } from './_base.js';
const URL_PP = process.env.PUSHINPAY_URL || 'https://api.pushinpay.com.br', ESPERA = 65e3;
export const ligado = () => !!process.env.PUSHINPAY_TOKEN;
const pede = (caminho, corpo) => fetch(URL_PP + caminho, { method: corpo ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + process.env.PUSHINPAY_TOKEN, accept: 'application/json', 'content-type': 'application/json' }, body: corpo && JSON.stringify(corpo), signal: AbortSignal.timeout(5500) });
// Endereços assinados: um para o comprador acompanhar, outro só para a PushinPay avisar.
export const passe = (tipo, id) => id + '.' + sela(tipo + ':' + id);
export const abre = (tipo, t) => { const m = /^(\d{1,15})\.([\w-]{20,60})$/.exec(String(t || '')); return m && confere(m[2], sela(tipo + ':' + m[1])) ? Number(m[1]) : null; };

export async function cria(venda, host) {
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL || host;
  const r = await pede('/api/pix/cashIn', { value: venda.valor, webhook_url: `https://${site}/api/aviso?v=${passe('aviso', venda.id)}` });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id || !d.qr_code) { console.error('pix', r.status, String(d?.message || '').slice(0, 160)); return null; }
  const qr = String(d.qr_code_base64 || ''), img = qr.startsWith('data:') ? qr : 'data:image/png;base64,' + qr;
  return { id: String(d.id).toLowerCase(), pix: { emv: String(d.qr_code).slice(0, 1200), qr: /^data:image\/png;base64,[A-Za-z0-9+/=]{80,60000}$/.test(img) ? img : '' } };
}
// Libera na ordem que aguenta queda no meio: a venda só vira "paga" depois do acesso gravado.
async function libera(v) {
  if (v.situacao == 'devolvida') return v.situacao;
  let aluno = v.aluno;
  if (!aluno) { await q('insert into alunos(email, nome) values ($1, $2) on conflict (email) do nothing', [v.email, v.nome]); aluno = (await q('select id from alunos where email = $1', [v.email]))[0].id; }
  await q('insert into acessos(aluno, produto, venda) values ($1, $2, $3) on conflict (aluno, produto) do nothing', [aluno, v.produto, v.id]);
  await q("update vendas set situacao = 'paga', aluno = $1, paga_em = $2, pix = null where id = $3 and situacao <> 'devolvida'", [aluno, new Date().toISOString(), v.id]);
  return 'paga';
}
export async function aplica(v, status) {
  if (status == 'paid') return v.situacao == 'paga' ? 'paga' : libera(v);
  if (status == 'created' || !status) return v.situacao;
  if (v.situacao == 'paga') { await q('delete from acessos where venda = $1', [v.id]); await q("update vendas set situacao = 'devolvida' where id = $1", [v.id]); return 'devolvida'; }
  if (v.situacao == 'espera' && status == 'canceled') { await q("update vendas set situacao = 'cancelada', pix = null where id = $1 and situacao = 'espera'", [v.id]); return 'cancelada'; }
  return v.situacao;
}
export const venda = async id => (await q('select id, aluno, produto, valor, meio, transacao, situacao, email, nome, pix, criado from vendas where id = $1', [id]))[0];
// aviso = o que a PushinPay disse no endereço assinado; só vale sozinho quando a consulta ainda não é permitida.
export async function verifica(v, aviso) {
  if (!v?.transacao || v.meio != 'pix' || !ligado()) return { situacao: v?.situacao };
  const agora = Date.now(), vez = await q('update vendas set conferida = $1 where id = $2 and (conferida is null or conferida < $3) returning id', [new Date(agora).toISOString(), v.id, new Date(agora - ESPERA).toISOString()]);
  if (vez.length) {
    try {
      const r = await pede('/api/transactions/' + v.transacao), d = r.ok ? await r.json() : null;
      if (d && String(d.id).toLowerCase() == v.transacao && Number(d.value) == v.valor) return { situacao: await aplica(v, d.status), consultou: true, status: d.status };
      console.error('consulta', r.status, 'venda', v.id);
    } catch (e) { console.error('consulta', e.name, 'venda', v.id); }
  }
  if (aviso && String(aviso.id).toLowerCase() == v.transacao && Number(aviso.value) == v.valor) return { situacao: await aplica(v, aviso.status), status: aviso.status, consultou: false };
  return { situacao: v.situacao, consultou: false };
}
