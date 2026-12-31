// Painel: toda leitura e toda mudança confere, no servidor, se é o dono.
import { ligado, venda, verifica } from './_pix.js';
import { ligadoCartao, verificaCartao } from './_cartao.js';
import { q, rota, quem, dono, email, ler, texto, Aviso } from './_base.js';
const num = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Aviso(400, 'Item não encontrado'); return n; };
const TIPOS = ['Pack', 'Elementos', 'Skill', 'Curso'], SIT = ['venda', 'breve', 'rascunho'];
export default rota(async req => {
  const e = quem(req); if (!e) throw new Aviso(401, 'Entre para continuar');
  if (e != await dono()) throw new Aviso(403, 'Só o dono abre o painel');
  if (req.method == 'GET') {
    const [p, a, ac, v, aj] = await Promise.all([q('select id, nome, tipo, resumo, preco, situacao, capa, pagina, pix, cartao from produtos order by id'), q('select id, email, nome, criado from alunos order by id desc'), q('select aluno, produto from acessos'), q('select id, aluno, produto, valor, meio, situacao, criado, email, nome from vendas order by id desc limit 1000'), q("select valor from ajustes where chave = 'aviso'")]);
    return { P: p.map(x => ({ ...x, id: Number(x.id), capa: ler(x.capa), pix: !!x.pix, cartao: !!x.cartao })), A: a.map(x => ({ ...x, id: Number(x.id), pack: ac.filter(y => Number(y.aluno) == Number(x.id)).map(y => Number(y.produto)) })), V: v.map(x => ({ ...x, id: Number(x.id), aluno: x.aluno == null ? null : Number(x.aluno), produto: Number(x.produto) })), aviso: ler(aj[0]?.valor) || '', pix: ligado(), cartao: ligadoCartao() };
  }
  const c = req.body || {};
  if (c.acao == 'produto') {
    const n = texto(c.nome, 60), preco = Number(c.preco) || 0; if (!n) throw new Aviso(400, 'Escreva o nome do produto');
    if (!TIPOS.includes(c.tipo) || !SIT.includes(c.situacao)) throw new Aviso(400, 'Escolha o tipo e a situação');
    if (!Number.isInteger(preco) || preco < 0 || preco > 5000000) throw new Aviso(400, 'Confira o preço');
    if (c.situacao == 'venda' && preco < 50) throw new Aviso(400, 'Para vender, coloque um preço de pelo menos R$ 0,50');
    if (c.situacao == 'venda' && !c.pix && !c.cartao) throw new Aviso(400, 'Escolha PIX, cartão ou os dois');
    const capa = (Array.isArray(c.capa) ? c.capa.slice(0, 3) : []).map(u => { u = String(u || ''); if (u && !/^img\/[\w/-]+\.webp$/.test(u) && !(u.length < 280000 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(u))) throw new Aviso(400, 'Uma das imagens da capa não serve'); return u; });
    const d = [n, c.tipo, texto(c.resumo, 120), preco, c.situacao, JSON.stringify(capa), !!c.pix, !!c.cartao];
    const r = c.id ? await q('update produtos set nome = $1, tipo = $2, resumo = $3, preco = $4, situacao = $5, capa = $6, pix = $7, cartao = $8 where id = $9 returning id', [...d, num(c.id)]) : await q('insert into produtos(nome, tipo, resumo, preco, situacao, capa, pix, cartao) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id', d);
    if (!r.length) throw new Aviso(404, 'Produto não encontrado'); return { id: Number(r[0].id) };
  }
  if (c.acao == 'aluno') {
    const m = email(c.email); if (!m) throw new Aviso(400, 'Confira o e-mail digitado');
    const r = await q('insert into alunos(email, nome) values ($1, $2) on conflict (email) do nothing returning id', [m, texto(c.nome, 60)]);
    if (!r.length) throw new Aviso(409, 'Esse e-mail já está na lista'); return { id: Number(r[0].id) };
  }
  if (c.acao == 'acesso') {
    const al = num(c.aluno), pr = num(c.produto);
    if (!(await q('select 1 as um from alunos where id = $1', [al])).length || !(await q('select 1 as um from produtos where id = $1', [pr])).length) throw new Aviso(404, 'Aluno ou produto não encontrado');
    if (c.tem) await q('insert into acessos(aluno, produto) values ($1, $2) on conflict (aluno, produto) do nothing', [al, pr]); else await q('delete from acessos where aluno = $1 and produto = $2', [al, pr]);
    return;
  }
  if (c.acao == 'conferir') {
    const v = await venda(num(c.venda)); if (!v) throw new Aviso(404, 'Venda não encontrada');
    const r = await (v.meio == 'cartao' ? verificaCartao : verifica)(v); if (!r.consultou) throw new Aviso(429, 'Não deu para consultar agora. Espere um minuto e tente de novo');
    return { situacao: r.situacao };
  }
  if (c.acao == 'aviso') { await q("insert into ajustes(chave, valor) values ('aviso', $1) on conflict (chave) do update set valor = excluded.valor", [JSON.stringify(texto(c.aviso, 90))]); return; }
  throw new Aviso(400, 'Pedido não aceito');
});
