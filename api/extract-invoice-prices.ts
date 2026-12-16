import {
  extractInvoicePricesFromBase64,
  InvoiceExtractionHttpError,
} from '../server/extractInvoicePrices.ts';
import {
  checkRateLimit,
  extractBearerToken,
  getClientIp,
  verifyFirebaseIdToken,
} from '../server/authMiddleware.ts';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '20mb',
    },
  },
};

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée. Utilisez POST.' });
    return;
  }

  try {
    const token = extractBearerToken(req.headers?.authorization);
    if (!token) {
      res.status(401).json({
        error: 'Authentification Google Cloud requise pour utiliser l’analyse de factures.',
      });
      return;
    }

    let verifiedUser;
    try {
      verifiedUser = await verifyFirebaseIdToken(token);
    } catch (authErr: any) {
      res.status(401).json({
        error: String(authErr?.message || 'Session Google invalide ou expirée.'),
      });
      return;
    }

    const rateKey = `extract:${verifiedUser.uid}:${getClientIp(req)}`;
    const limitStatus = checkRateLimit(rateKey, 25, 15 * 60 * 1000);
    if (!limitStatus.allowed) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({
        error: `Trop de requêtes d’analyse. Réessayez dans ${limitStatus.retryAfterSec} secondes.`,
      });
      return;
    }

    const body =
      typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

    const result = await extractInvoicePricesFromBase64({
      fileName: body.fileName,
      mimeType: body.mimeType,
      dataBase64: body.dataBase64,
    });

    res.status(200).json(result);
  } catch (err: any) {
    console.error('[api/extract-invoice-prices] Error:', err);
    if (err instanceof InvoiceExtractionHttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: String(err?.message || 'Erreur lors de la lecture de la facture.'),
    });
  }
}
