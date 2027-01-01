// Arquivos dos produtos, num balde fechado do Cloudflare R2. Ninguém abre sem um link assinado, que vale poucos minutos.
import { createHash, createHmac } from 'node:crypto';
const lista = t => t.split(' ').map((n, i) => String(i + 1).padStart(2, '0') + '-' + n);
const MKT = lista('ima iceberg torneira ampulheta alvo funil xadrez lampada megafone vitrine'), PROV = lista('caracol congelou pipoca girar volume cobertura ping barbante no campainha'), NEON = lista('foguete grafico carrinho email curtida video calendario clique trofeu pesquisa');
const CORES = ['verde', 'laranja', 'azul', 'roxo', 'apagado'];
// Devolve o caminho no balde, ou null se o pedido não existe. O texto do visitante nunca entra no caminho.
export function caminho(pagina, f, arquivo) {
  const m = /^([a-z]{3,7})-(\d)$/.exec(f), i = m && +m[2];
  if (pagina == 'arquivos' || pagina == 'arquivos/provedor') {
    const mk = pagina == 'arquivos', d = mk ? 'Pack Marketing/' : 'Pack Provedor/';
    if (f == 'tudo') return d + (mk ? 'Pack-Marketing-Digital.zip' : 'Pack-Provedor-de-Internet.zip');
    return m && (m[1] == 'psd' || m[1] == 'png') ? `${d}${m[1].toUpperCase()}/${(mk ? MKT : PROV)[i]}.${m[1]}` : null;
  }
  if (pagina == 'arquivos/neon') return f == 'tudo' ? 'Pack Neon 3D/Pack-Neon-3D.zip' : m && CORES.includes(m[1]) ? `Pack Neon 3D/PNG/${m[1]}/${NEON[i]}-${m[1]}.png` : null;
  return f == 'tudo' && arquivo ? arquivo : null;
}
const E = process.env, sha = t => createHash('sha256').update(t).digest('hex'), hm = (k, t) => createHmac('sha256', k).update(t).digest();
const cod = t => encodeURIComponent(t).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
// Assinatura padrão da Amazon (SigV4), a mesma que o R2 usa.
export function assinaUrl({ base, objeto, id, segredo, regiao = 'auto', dura = 600, metodo = 'GET', extra = {}, agora = new Date() }) {
  const u = new URL(base), q = agora.toISOString().replace(/[-:]|\.\d{3}/g, ''), dia = q.slice(0, 8), escopo = `${dia}/${regiao}/s3/aws4_request`;
  const via = (u.pathname == '/' ? '' : u.pathname) + '/' + objeto.split('/').map(cod).join('/');
  const p = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${id}/${escopo}`, 'X-Amz-Date': q, 'X-Amz-Expires': String(dura), 'X-Amz-SignedHeaders': 'host', ...extra };
  const qs = Object.entries(p).map(([k, v]) => [cod(k), cod(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x.join('=')).join('&');
  const k = ['s3', 'aws4_request'].reduce(hm, hm(hm('AWS4' + segredo, dia), regiao));
  const s = hm(k, ['AWS4-HMAC-SHA256', q, escopo, sha([metodo, via, qs, 'host:' + u.host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n'))].join('\n')).toString('hex');
  return `${u.origin}${via}?${qs}&X-Amz-Signature=${s}`;
}
export const ligadoArquivos = () => !!(E.R2_ACCOUNT_ID && E.R2_ACCESS_KEY_ID && E.R2_SECRET_ACCESS_KEY && E.R2_BUCKET);
const opc = () => ({ base: `${E.R2_URL || `https://${E.R2_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`}/${E.R2_BUCKET.trim()}`, id: E.R2_ACCESS_KEY_ID.trim(), segredo: E.R2_SECRET_ACCESS_KEY.trim() });
export async function existe(objeto) { const r = await fetch(assinaUrl({ ...opc(), objeto, metodo: 'HEAD', dura: 60 }), { method: 'HEAD', signal: AbortSignal.timeout(8000) }); if (r.ok) return true; if (r.status == 404) return false; throw new Error('R2 respondeu ' + r.status); }
export const link = objeto => assinaUrl({ ...opc(), objeto, extra: { 'response-content-disposition': `attachment; filename="${objeto.split('/').pop()}"` } });
