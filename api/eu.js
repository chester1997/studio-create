// O que a pessoa logada pode ver.
import { q, rota, quem, dono, ler, texto, Aviso } from './_base.js';
export default rota(async req => {
  const e = quem(req); if (!e) throw new Aviso(401, 'Entre para continuar');
  const ehDono = e == await dono(), a = (await q('select id, nome from alunos where email = $1', [e]))[0];
  if (!ehDono && !a) throw new Aviso(401, 'Entre para continuar');
  if (req.method == 'POST') {
    const n = texto(req.body?.nome, 24); if (!n) throw new Aviso(400, 'Escreva um nome');
    if (a) await q('update alunos set nome = $1 where id = $2', [n, a.id]);
    if (ehDono) await q("insert into ajustes(chave, valor) values ('dono_nome', $1) on conflict (chave) do update set valor = excluded.valor", [JSON.stringify(n)]);
    return { nome: n };
  }
  // O dono pode se ver como aluno: aí só fica liberado o que o e-mail dele comprou de verdade. Só tira acesso, nunca dá.
  const simula = ehDono && new URL(req.url, 'http://x').searchParams.get('como') == 'aluno';
  const tem = new Set(a ? (await q('select produto from acessos where aluno = $1', [a.id])).map(x => Number(x.produto)) : []);
  const aj = Object.fromEntries((await q("select chave, valor from ajustes where chave in ('aviso','dono_nome')")).map(x => [x.chave, ler(x.valor)]));
  const produtos = (await q('select id, nome, tipo, resumo, preco, situacao, capa, pagina, pix, cartao, (arquivo is not null) as arquivo from produtos order by id')).map(p => ({ ...p, id: Number(p.id), pix: !!p.pix, arquivo: !!p.arquivo, cartao: !!p.cartao, capa: ler(p.capa), liberado: (ehDono && !simula) || tem.has(Number(p.id)) })).filter(p => p.liberado || p.situacao != 'rascunho');
  return { email: e, nome: (ehDono && aj.dono_nome) || a?.nome || '', dono: ehDono, simula, aviso: aj.aviso || '', produtos };
});
