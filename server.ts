import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  extractInvoicePricesFromBase64,
  InvoiceExtractionHttpError,
} from './server/extractInvoicePrices.ts';
import {
  checkRateLimit,
  extractBearerToken,
  getClientIp,
  verifyFirebaseIdToken,
} from './server/authMiddleware.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Support PDF invoices encoded as base64 (bounded to 20mb)
  app.use(express.json({ limit: '20mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Extract part references & purchase prices (AED) from a supplier PDF or image invoice
  app.post('/api/extract-invoice-prices', async (req, res) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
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

      const result = await extractInvoicePricesFromBase64({
        fileName: req.body?.fileName,
        mimeType: req.body?.mimeType,
        dataBase64: req.body?.dataBase64,
      });
      res.json(result);
    } catch (err: any) {
      console.error('[extract-invoice-prices] Error:', err);
      if (err instanceof InvoiceExtractionHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({
        error: String(err?.message || 'Erreur lors de la lecture de la facture.'),
      });
    }
  });

  // Mount Vite in dev, or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
