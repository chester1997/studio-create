// Compra: mostra o produto, cobra no PIX ou no cartão e responde se já foi pago. Não precisa estar logado.
import { q, rota, email, texto, ler, Aviso } from './_base.js';
import { ligado, passe, abre, cria, venda, verifica } from './_pix.js';
import { serveCartao, campos, cpf, cobra, estado, verificaCartao } from './_cartao.js';
const ips = new Map();
const calma = req => { // no máximo 8 cobranças por endereço de internet a cada 10 minutos
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0], t = Date.now(), l = (ips.get(ip) || []).filter(x => t - x < 6e5);
  if (l.length >= 8) throw new Aviso(429, 'Muitas tentativas. Espere alguns minutos'); if (ips.size > 5000) ips.clear(); l.push(t); ips.set(ip, l);
};
const publico = p => ({ id: Number(p.id), nome: p.nome, tipo: p.tipo, resumo: p.resumo, preco: p.preco, capa: ler(p.capa), pix: !!p.pix && ligado(), cartao: serveCartao(p) });
const vende = p => p.pix || p.cartao;
const CAMPOS = "select id, nome, tipo, resumo, preco, capa, pix, cartao from produtos where situacao = 'venda' and (pix or cartao)";
const mostra = v => { const p = ler(v.pix) || {}; return { v: passe('ver', Number(v.id)), situacao: v.situacao, valor: v.valor, email: v.email, ...(v.situacao == 'espera' && p.emv ? { emv: p.emv, qr: p.qr } : {}) }; };
const token = x => typeof x == 'string' && x.length <= 4000 && /^card_token\.[\w.~+/=:-]{8,}$/.test(x) ? x : null;
const situa = v => { const s = estado(v); return { v: passe('ver', Number(v.id)), situacao: v.situacao, valor: v.valor, email: v.email, andamento: !!s.em }; };
export default rota(async req => {
  const u = new URL(req.url, 'http://x').searchParams;
  if (req.method == 'GET') {
    if (u.has('v')) { const id = abre('ver', u.get('v')), v = id && await venda(id); if (!v) throw new Aviso(404, 'Compra não encontrada'); return { situacao: v.situacao }; }
    if (u.has('p')) { const p = /^\d{1,12}$/.test(u.get('p')) && (await q(CAMPOS + ' and id = $1', [Number(u.get('p'))]))[0]; const x = p && publico(p); if (!x || !vende(x)) throw new Aviso(404, 'Este produto não está à venda agora'); return x; }
    return (await q(CAMPOS + ' order by id')).map(publico).filter(vende);
  }
  const c = req.body || {};
  if (c.acao == 'conferir') { // o botão "Já paguei"
    const id = abre('ver', c.v), v = id && await venda(id); if (!v) throw new Aviso(404, 'Compra não encontrada');
    return { situacao: v.situacao == 'espera' ? (await (v.meio == 'cartao' ? verificaCartao : verifica)(v)).situacao : v.situacao };
  }
  if (c.acao == 'pagar') { // cartão: chega só um código de uso único, nunca o número
    const id = abre('ver', c.v), v = id && await venda(id); if (!v || v.meio != 'cartao') throw new Aviso(404, 'Compra não encontrada');
    if (v.situacao != 'espera') return { situacao: v.situacao };
    const t = token(c.token), doc = cpf(c.cpf); if (!doc) throw new Aviso(400, 'Confira o CPF'); if (!t) throw new Aviso(400, 'Confira os dados do cartão');
    if (estado(v).em) return { situacao: 'espera', andamento: true };
    calma(req);
    const r = await cobra(v, { token: t, cpf: doc, ip: String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim(), navegador: texto(req.headers['user-agent'], 400) || 'desconhecido', site: process.env.VERCEL_PROJECT_PRODUCTION_URL || req.headers.host });
    if (r == 'recusada') throw new Aviso(402, 'O banco não aprovou. Confira os dados ou use outro cartão');
    if (r == 'chega') throw new Aviso(429, 'Foram muitas tentativas nesta compra. Pague com PIX ou tente mais tarde');
    if (r == 'fora') throw new Aviso(503, 'O cartão não está respondendo agora. Nada foi cobrado');
    return { situacao: 'espera', andamento: true };
  }
  if (c.acao == 'tentativa') { // a tela pergunta ao nosso banco; a SyncPay só é consultada se o aviso dela demorar
    const id = abre('ver', c.v); let v = id && await venda(id); if (!v || v.meio != 'cartao') throw new Aviso(404, 'Compra não encontrada');
    let s = estado(v); if (v.situacao == 'espera' && s.em && Date.now() - s.em > 4e4 && v.transacao) { await verificaCartao(v); v = await venda(id); s = estado(v); }
    if (v.situacao != 'espera') return { situacao: v.situacao };
    return s.em ? { situacao: 'espera', andamento: true } : { situacao: 'espera', andamento: false, recado: s.recusa ? 'O banco não aprovou. Confira os dados ou use outro cartão' : '' };
  }
  if (!['pix', 'cartao'].includes(c.acao)) throw new Aviso(400, 'Pedido não aceito');
  const e = email(c.email), nome = texto(c.nome, 60); if (!nome) throw new Aviso(400, 'Escreva o seu nome'); if (!e) throw new Aviso(400, 'Confira o e-mail digitado');
  if (!Number.isInteger(c.produto)) throw new Aviso(400, 'Produto não encontrado');
  const p = (await q(CAMPOS + ' and id = $1', [c.produto]))[0]; if (!p) throw new Aviso(404, 'Este produto não está à venda agora');
  if (c.acao == 'cartao' ? !serveCartao(p) : !p.pix) throw new Aviso(400, 'Escolha outra forma de pagamento');
  if (c.acao == 'pix' && !ligado()) throw new Aviso(503, 'O pagamento ainda não está ligado');
  if ((await q('select 1 as um from acessos a join alunos l on l.id = a.aluno where l.email = $1 and a.produto = $2', [e, p.id])).length) throw new Aviso(409, 'Este e-mail já tem este produto. É só entrar na área de membros');
  const desde = m => new Date(Date.now() - m * 6e4).toISOString();
  const poucas = async () => { if (Number((await q('select count(*) as n from vendas where email = $1 and criado > $2', [e, desde(60)]))[0].n) >= 6) throw new Aviso(429, 'Muitas tentativas. Espere alguns minutos'); };
  if (c.acao == 'cartao') { // só guarda o pedido; a cobrança acontece no "pagar"
    let v = (await q("select id, valor, situacao, email, pix from vendas where email = $1 and produto = $2 and valor = $3 and meio = 'cartao' and situacao = 'espera' and criado > $4 order by id desc limit 1", [e, p.id, p.preco, desde(60)]))[0];
    if (v) await q('update vendas set nome = $1 where id = $2', [nome, v.id]);
    else { calma(req); await poucas(); v = { id: Number((await q("insert into vendas(produto, valor, meio, email, nome) values ($1, $2, 'cartao', $3, $4) returning id", [p.id, p.preco, e, nome]))[0].id), valor: p.preco, email: e, situacao: 'espera' }; }
    return { ...situa(v), ...campos() };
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
