// Entrega: só quem comprou (ou o dono) recebe um link, que vale 10 minutos.
import { q, rota, quem, dono, Aviso } from './_base.js';
import { caminho, existe, link, ligadoArquivos } from './_arquivos.js';
export default rota(async req => {
  const e = quem(req); if (!e) throw new Aviso(401, 'Entre para continuar');
  if (req.method != 'GET') throw new Aviso(405, 'Pedido não aceito');
  const b = new URL(req.url, 'http://x').searchParams, n = Number(b.get('p')); if (!Number.isInteger(n) || n < 1) throw new Aviso(400, 'Arquivo não encontrado');
  const total = e == await dono() && b.get('como') != 'aluno'; // vendo como aluno, o dono só baixa o que comprou
  if (!total && !(await q('select 1 as um from acessos c join alunos a on a.id = c.aluno where a.email = $1 and c.produto = $2', [e, n])).length) throw new Aviso(403, 'Este produto ainda não está liberado para você');
  const p = (await q('select pagina, arquivo from produtos where id = $1', [n]))[0], o = p && caminho(p.pagina, String(b.get('f') || ''), p.arquivo);
  if (!o) throw new Aviso(404, 'Arquivo não encontrado');
  if (!ligadoArquivos()) throw new Aviso(503, 'Os arquivos ainda não foram colocados. Tente de novo mais tarde');
  if (!await existe(o)) { console.error('falta no R2: ' + o); throw new Aviso(404, 'Este arquivo ainda não foi colocado. Fale com a gente'); }
  return { url: link(o) };
});
