// Compra: mostra o produto, cobra no PIX ou no cartão e responde se já foi pago. Não precisa estar logado.
import { q, rota, email, texto, ler, Aviso } from './_base.js';
import { ligado, passe, abre, cria, venda, verifica, criaCartao, camposCartao, pagaCartao, tentativa } from './_pix.js';
const ips = new Map();
const calma = req => { // no máximo 8 cobranças por endereço de internet a cada 10 minutos
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0], t = Date.now(), l = (ips.get(ip) || []).filter(x => t - x < 6e5);
  if (l.length >= 8) throw new Aviso(429, 'Muitas tentativas. Espere alguns minutos'); if (ips.size > 5000) ips.clear(); l.push(t); ips.set(ip, l);
};
const publico = p => ({ id: Number(p.id), nome: p.nome, tipo: p.tipo, resumo: p.resumo, preco: p.preco, capa: ler(p.capa), pix: !!p.pix, cartao: !!p.cartao });
const CAMPOS = "select id, nome, tipo, resumo, preco, capa, pix, cartao from produtos where situacao = 'venda' and (pix or cartao)";
const mostra = v => { const p = ler(v.pix) || {}; return { v: passe('ver', Number(v.id)), situacao: v.situacao, valor: v.valor, email: v.email, ...(v.situacao == 'espera' && p.emv ? { emv: p.emv, qr: p.qr } : {}) }; };
const codigo = (x, max) => typeof x == 'string' && x.length <= max && /^[\w.:-]{6,}$/.test(x) && !/^[\d-]+$/.test(x) ? x : null;
const FORA = 'O cartão ainda não está liberado. Pague com PIX por enquanto';
const RECADO = { processing: 'Costuma levar alguns segundos', pending_review: 'O pagamento está em análise', challenge_required: 'O seu banco pediu uma confirmação' };
export default rota(async req => {
  const u = new URL(req.url, 'http://x').searchParams;
  if (req.method == 'GET') {
    if (u.has('v')) { const id = abre('ver', u.get('v')), v = id && await venda(id); if (!v) throw new Aviso(404, 'Compra não encontrada'); return { situacao: v.situacao }; }
    if (u.has('p')) { const p = /^\d{1,12}$/.test(u.get('p')) && (await q(CAMPOS + ' and id = $1', [Number(u.get('p'))]))[0]; if (!p) throw new Aviso(404, 'Este produto não está à venda agora'); return publico(p); }
    return (await q(CAMPOS + ' order by id')).map(publico);
  }
  const c = req.body || {};
  if (c.acao == 'conferir') { // o botão "Já paguei"
    const id = abre('ver', c.v), v = id && await venda(id); if (!v) throw new Aviso(404, 'Compra não encontrada');
    return { situacao: v.situacao == 'espera' ? (await verifica(v)).situacao : v.situacao };
  }
  if (c.acao == 'pagar') { // cartão: chega só um código de uso único, nunca o número
    const id = abre('ver', c.v), v = id && await venda(id); if (!v || v.meio != 'cartao') throw new Aviso(404, 'Compra não encontrada');
    if (v.situacao != 'espera') return { situacao: v.situacao };
    const d = { token: codigo(c.token, 200), sessao: codigo(c.sessao, 200), fraude: codigo(c.fraude, 60), parcelas: c.parcelas };
    if (!d.token || !d.sessao || !Number.isInteger(d.parcelas) || d.parcelas < 1 || d.parcelas > 12) throw new Aviso(400, 'Confira os dados do cartão');
    const r = await pagaCartao(v, d);
    if (r.n == 409) throw new Aviso(409, 'Já existe um pagamento em andamento nesta compra. Espere um minuto e confira');
    if (![200, 202].includes(r.n) || !codigo(r.d?.uuid, 60)) throw new Aviso(502, 'O pagamento não foi enviado. Nada foi cobrado. Tente de novo');
    await q('update vendas set pix = $1 where id = $2', [JSON.stringify({ t: r.d.uuid }), v.id]);
    return { situacao: 'espera', status: 'processing', recado: RECADO.processing };
  }
  if (c.acao == 'tentativa') {
    const id = abre('ver', c.v), v = id && await venda(id); if (!v || v.meio != 'cartao') throw new Aviso(404, 'Compra não encontrada');
    const t = ler(v.pix)?.t; if (v.situacao != 'espera' || !t) return { situacao: v.situacao };
    const d = await tentativa(v, t); if (!d) return { situacao: 'espera', status: 'processing', recado: RECADO.processing };
    if (d.status == 'paid') return { situacao: 'paga' };
    if (RECADO[d.status]) return { situacao: 'espera', status: d.status, recado: RECADO[d.status], ...(d.status == 'challenge_required' && { desafio: String(d.challenge_token || '') }) };
    return { situacao: 'espera', status: 'recusado', tentar: !!d.retry_allowed, recado: d.retry_allowed ? 'O banco não aprovou. Confira os dados ou use outro cartão' : 'O banco não aprovou esta compra. Tente com PIX' };
  }
  if (!['pix', 'cartao'].includes(c.acao)) throw new Aviso(400, 'Pedido não aceito');
  const e = email(c.email), nome = texto(c.nome, 60); if (!nome) throw new Aviso(400, 'Escreva o seu nome'); if (!e) throw new Aviso(400, 'Confira o e-mail digitado');
  if (!Number.isInteger(c.produto)) throw new Aviso(400, 'Produto não encontrado');
  const p = (await q(CAMPOS + ' and id = $1', [c.produto]))[0]; if (!p) throw new Aviso(404, 'Este produto não está à venda agora');
  if (!p[c.acao]) throw new Aviso(400, 'Escolha outra forma de pagamento');
  if (!ligado()) throw new Aviso(503, 'O pagamento ainda não está ligado');
  if ((await q('select 1 as um from acessos a join alunos l on l.id = a.aluno where l.email = $1 and a.produto = $2', [e, p.id])).length) throw new Aviso(409, 'Este e-mail já tem este produto. É só entrar na área de membros');
  const desde = m => new Date(Date.now() - m * 6e4).toISOString();
  const poucas = async () => { if (Number((await q('select count(*) as n from vendas where email = $1 and criado > $2', [e, desde(60)]))[0].n) >= 6) throw new Aviso(429, 'Muitas tentativas. Espere alguns minutos'); };
  if (c.acao == 'cartao') {
    let v = (await q("select id, valor, meio, situacao, email, transacao from vendas where email = $1 and produto = $2 and valor = $3 and meio = 'cartao' and situacao = 'espera' and transacao is not null and criado > $4 order by id desc limit 1", [e, p.id, p.preco, desde(60)]))[0], f = v && await camposCartao(v);
    if (f?.estado == 'approved') return { ...mostra(v), situacao: (await verifica(await venda(v.id))).situacao, estado: f.estado };
    if (!f || f.estado == 'closed') {
      calma(req); await poucas();
      v = { id: Number((await q("insert into vendas(produto, valor, meio, email, nome) values ($1, $2, 'cartao', $3, $4) returning id", [p.id, p.preco, e, nome]))[0].id), valor: p.preco, email: e, situacao: 'espera' };
      const n = await criaCartao(v, req.headers.host).catch(x => (console.error('cartao', x.name), null));
      if (n?.id) { await q('update vendas set transacao = $1 where id = $2', [n.id, v.id]); v.transacao = n.id; }
      f = n?.id ? await camposCartao(v).catch(() => null) : n;
      if (!f || f.fechado) { await q("update vendas set situacao = 'cancelada' where id = $1", [v.id]); throw new Aviso(f ? 503 : 502, f ? FORA : 'O cartão não abriu agora. Tente de novo em um minuto'); }
    }
    return { ...mostra(v), ...f };
  }
  const velho = (await q("select id, valor, situacao, email, pix from vendas where meio = 'pix' and email = $1 and produto = $2 and valor = $3 and situacao = 'espera' and pix is not null and criado > $4 order by id desc limit 1", [e, p.id, p.preco, desde(20)]))[0];
  if (velho) return mostra(velho); // pediu de novo em seguida: devolve o mesmo PIX, sem cobrar em dobro
  calma(req);
  await poucas();
  const v = { id: Number((await q("insert into vendas(produto, valor, meio, email, nome) values ($1, $2, 'pix', $3, $4) returning id", [p.id, p.preco, e, nome]))[0].id), valor: p.preco, email: e, situacao: 'espera' };
  const f = await cria(v, req.headers.host).catch(x => (console.error('pix', x.name), null));
  if (!f) { await q("update vendas set situacao = 'cancelada' where id = $1", [v.id]); throw new Aviso(502, 'O PIX não saiu agora. Tente de novo em um minuto'); }
  await q('update vendas set transacao = $1, pix = $2 where id = $3', [f.id, JSON.stringify(f.pix), v.id]);
  return mostra({ ...v, pix: f.pix });
});
