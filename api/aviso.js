// A PushinPay chama este endereço quando a compra muda. Sem a assinatura certa, nada acontece.
import { abre, venda, verifica } from './_pix.js';
export default async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const id = req.method == 'POST' ? abre('aviso', new URL(req.url, 'http://x').searchParams.get('v')) : null; if (!id) return res.status(404).json({ ok: false });
    const v = await venda(id); if (!v) return res.status(404).json({ ok: false });
    const c = req.body && typeof req.body == 'object' ? req.body : {}, r = await verifica(v, c);
    // Avisou "pago" e ainda não está pago aqui: pede para a PushinPay tentar de novo.
    if (c.status == 'paid' && !['paga', 'devolvida'].includes(r.situacao)) return res.status(503).json({ ok: false });
    res.status(200).json({ ok: true });
  } catch (e) { console.error('aviso', e.message); res.status(500).json({ ok: false }); }
};
