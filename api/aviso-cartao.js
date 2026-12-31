// A SyncPay chama este endereço quando uma venda no cartão muda. Só vale com a assinatura dela, conferida no texto cru.
import { assinado, recebe } from './_cartao.js';
const diz = (n, ok) => new Response(JSON.stringify({ ok }), { status: n, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
export async function POST(req) {
  try {
    const cru = await req.text(); if (cru.length > 1e5 || !assinado(req.headers.get('x-syncpay-signature'), cru)) return diz(401, false);
    const d = JSON.parse(cru); if (d.test || !/^transaction\./.test(d.event || '')) return diz(200, true);
    return await recebe(d.transaction) ? diz(200, true) : diz(503, false);
  } catch (e) { console.error('aviso-cartao', e.message); return diz(500, false); }
}
