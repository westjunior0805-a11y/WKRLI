import React, { useState } from 'react';
import { Quote } from '../../types';
import { formatFCFA, formatDate } from '../../utils/formatters';
import { downloadElementAsPdf, printElementById } from '../../utils/pdfExporter';
import {
  Printer,
  X,
  FileText,
  Building2,
  User,
  CheckCircle2,
  Phone,
  Mail,
  MapPin,
  Calendar,
  CreditCard,
  ShieldCheck,
  Download,
} from 'lucide-react';

import { useStock } from '../../context/StockContext';
import { getCompanyDisplayName } from '../../utils/companyDisplay';

interface QuotePrintModalProps {
  quote: Quote | null;
  onClose: () => void;
}

export const QuotePrintModal: React.FC<QuotePrintModalProps> = ({ quote, onClose }) => {
  const { companyInfo } = useStock();
  const [printPaperSize, setPrintPaperSize] = useState<'A4' | 'TICKET'>('A4');
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [showStamp, setShowStamp] = useState<boolean>(true);

  if (!quote) return null;

  const quoteCompanyLabel = getCompanyDisplayName(companyInfo, 'quotesAndOrders', 'WKRLI');

  const handlePrint = () => {
    const targetId = printPaperSize === 'TICKET' ? 'printable-ticket-quote' : 'printable-a4-quote';
    const format = printPaperSize === 'TICKET' ? 'TICKET_80MM' : 'A4';
    printElementById(targetId, format);
  };

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      const targetId = printPaperSize === 'TICKET' ? 'printable-ticket-quote' : 'printable-a4-quote';
      const format = printPaperSize === 'TICKET' ? 'TICKET_80MM' : 'A4';
      await downloadElementAsPdf(targetId, `Devis_${quote.quoteNumber}`, format);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden print:max-h-none print:shadow-none print:border-none print:w-full print:rounded-none">
        {/* Top Control Bar (Hidden on print) */}
        <div className="px-6 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500 text-slate-950 rounded-lg">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">Facture Devis / Proforma A4</span>
                <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-400 text-slate-950">
                  {quote.quoteNumber}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Format standard A4 commercial prêt pour impression, archivage ou export PDF
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Paper format selector */}
            <div className="inline-flex items-center p-0.5 bg-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setPrintPaperSize('A4')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  printPaperSize === 'A4'
                    ? 'bg-amber-500 text-slate-950 shadow-2xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Format A4
              </button>
              <button
                type="button"
                onClick={() => setPrintPaperSize('TICKET')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  printPaperSize === 'TICKET'
                    ? 'bg-amber-500 text-slate-950 shadow-2xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Format Ticket 80mm
              </button>
            </div>

            {companyInfo.stampUrl && printPaperSize === 'A4' && (
              <button
                type="button"
                onClick={() => setShowStamp((prev) => !prev)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                  showStamp
                    ? 'bg-slate-800 text-amber-300 border-amber-400/50 hover:bg-slate-700'
                    : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-white'
                }`}
                title="Afficher ou masquer le cachet et la signature sur ce devis"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{showStamp ? 'Cachet activé' : 'Sans cachet'}</span>
              </button>
            )}

            <button
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimer</span>
            </button>
            <button
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              title="Télécharger directement le fichier PDF"
            >
              <Download className="w-4 h-4" />
              <span>{isDownloadingPdf ? 'Génération...' : 'Télécharger PDF'}</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/60 print:p-0 print:bg-white print:overflow-visible">
          {printPaperSize === 'A4' ? (
            /* ============================================================== */
            /* FACTURE PROFORMA / DEVIS A4 — MISE EN PAGE ÉPURÉE              */
            /* ============================================================== */
            (() => {
              const hasItemDiscount = quote.items.some((it) => (it.discountPercent || 0) > 0);
              return (
                <div
                  id="printable-a4-quote"
                  className="mx-auto bg-white text-[#111111] border border-neutral-200 shadow-sm px-10 py-10 sm:px-14 sm:py-12 w-full max-w-[210mm] min-h-[297mm] flex flex-col justify-between font-sans print:border-none print:shadow-none print:px-8 print:py-8 print:m-0 print:w-full print:max-w-none"
                  style={{ boxSizing: 'border-box' }}
                >
                  <div>
                    {/* 1. En-tête épuré */}
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-8 pb-7 border-b border-neutral-200">
                      <div className="space-y-2.5 max-w-sm">
                        <div className="flex items-center gap-3">
                          {companyInfo.logoUrl && (
                            <img
                              src={companyInfo.logoUrl}
                              alt={quoteCompanyLabel}
                              className="h-11 w-auto max-w-[120px] object-contain shrink-0"
                            />
                          )}
                          <div>
                            <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[#111111] leading-tight">
                              {quoteCompanyLabel}
                            </h1>
                            {companyInfo.slogan && (
                              <p className="text-[12.5px] text-neutral-500 mt-0.5 leading-snug">
                                {companyInfo.slogan}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-[12.5px] text-neutral-600 leading-relaxed space-y-0.5">
                          {companyInfo.address && <p>{companyInfo.address}</p>}
                          {(companyInfo.phone || companyInfo.email) && (
                            <p>
                              {[companyInfo.phone, companyInfo.email].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="sm:text-right shrink-0 space-y-3">
                        <div>
                          <div className="font-display text-[26px] font-extrabold tracking-[-0.03em] text-[#111111] leading-none">
                            PROFORMA
                          </div>
                          <div className="text-[14px] font-mono font-semibold text-amber-700 mt-1.5 tabular-nums">
                            N° {quote.quoteNumber}
                          </div>
                        </div>

                        <dl className="text-[12.5px] space-y-1 text-neutral-600">
                          <div className="flex sm:justify-end gap-2">
                            <dt className="text-neutral-500">Date</dt>
                            <dd className="font-mono font-medium text-[#111111] tabular-nums">
                              {formatDate(quote.date)}
                            </dd>
                          </div>
                          {quote.validUntil && (
                            <div className="flex sm:justify-end gap-2">
                              <dt className="text-neutral-500">Validité</dt>
                              <dd className="font-mono font-medium text-[#111111] tabular-nums">
                                {quote.validUntil}
                              </dd>
                            </div>
                          )}
                          {quote.warehouseName && (
                            <div className="flex sm:justify-end gap-2">
                              <dt className="text-neutral-500">Magasin</dt>
                              <dd className="font-semibold text-[#111111]">
                                {quote.warehouseName}
                              </dd>
                            </div>
                          )}
                        </dl>
                      </div>
                    </div>

                    {/* 2. Destinataire & Conditions */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 py-6 border-b border-neutral-100 text-[13px]">
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
                          Destinataire
                        </div>
                        <div className="text-[15px] font-bold text-[#111111] tracking-[-0.01em]">
                          {quote.customerName}
                        </div>
                        {(quote.customerPhone || quote.customerEmail) && (
                          <div className="text-[12.5px] text-neutral-600">
                            {[quote.customerPhone, quote.customerEmail].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>

                      <div className="sm:text-right space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
                          Conseiller
                        </div>
                        <div className="font-semibold text-[#111111]">{quote.createdByName}</div>
                        <div className="text-[12px] text-neutral-500">
                          Paiement : Espèces, Wave, Orange Money, Chèque ou Virement
                        </div>
                      </div>
                    </div>

                    {/* 3. Tableau des articles — ouvert & aéré */}
                    <div className="pt-6">
                      <table className="w-full text-left text-[13px] border-collapse">
                        <thead>
                          <tr className="border-b-2 border-[#111111] text-[11.5px] font-bold uppercase tracking-[0.04em] text-neutral-600">
                            <th className="py-2.5 pr-3 w-36 bg-transparent">Référence</th>
                            <th className="py-2.5 px-2 bg-transparent">Désignation</th>
                            <th className="py-2.5 px-2 text-right w-18 bg-transparent">Qté</th>
                            <th className="py-2.5 px-2 text-right w-30 bg-transparent">P.U.</th>
                            {hasItemDiscount && (
                              <th className="py-2.5 px-2 text-right w-20 bg-transparent">Remise</th>
                            )}
                            <th className="py-2.5 pl-3 text-right w-34 bg-transparent">Montant</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {quote.items.map((item) => (
                            <tr key={item.articleId}>
                              <td className="py-3 pr-3 font-mono text-[12.5px] font-semibold text-[#111111] align-top tabular-nums">
                                {item.mainReference}
                              </td>
                              <td className="py-3 px-2 align-top">
                                <div className="font-medium text-[#111111] leading-snug">
                                  {item.designation}
                                </div>
                                {item.brand && (
                                  <div className="text-[11.5px] text-neutral-500 mt-0.5">
                                    {item.brand}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-[12.5px] text-[#111111] tabular-nums align-top whitespace-nowrap">
                                {item.quantity}
                                {item.unit && (
                                  <span className="text-[11px] font-sans text-neutral-500 ml-1">
                                    {item.unit}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-[12.5px] text-neutral-700 tabular-nums align-top whitespace-nowrap">
                                {formatFCFA(item.unitPrice)}
                              </td>
                              {hasItemDiscount && (
                                <td className="py-3 px-2 text-right font-mono text-[12.5px] text-neutral-600 tabular-nums align-top whitespace-nowrap">
                                  {item.discountPercent > 0 ? `-${item.discountPercent}%` : '—'}
                                </td>
                              )}
                              <td className="py-3 pl-3 text-right font-mono text-[13px] font-semibold text-[#111111] tabular-nums align-top whitespace-nowrap">
                                {formatFCFA(item.totalLine)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* 4. Totaux & Conditions */}
                    <div className="mt-8 pt-6 border-t border-neutral-200 flex flex-col sm:flex-row justify-between items-start gap-8">
                      <div className="flex-1 text-[12.5px] text-neutral-600 space-y-2 max-w-sm">
                        <p className="leading-relaxed">
                          {quote.terms ||
                            `Offre valable 30 jours, départ magasin ${quoteCompanyLabel}.`}
                        </p>
                        {quote.notes && (
                          <p className="text-neutral-500 leading-relaxed">{quote.notes}</p>
                        )}
                      </div>

                      <div className="w-full sm:w-80 text-[13px] space-y-2 shrink-0">
                        {quote.totalDiscount > 0 && (
                          <>
                            <div className="flex justify-between text-neutral-600">
                              <span>Sous-total</span>
                              <span className="font-mono tabular-nums text-[#111111]">
                                {formatFCFA(quote.subtotal)}
                              </span>
                            </div>
                            <div className="flex justify-between text-neutral-600">
                              <span>Remise</span>
                              <span className="font-mono tabular-nums text-[#111111]">
                                -{formatFCFA(quote.totalDiscount)}
                              </span>
                            </div>
                          </>
                        )}

                        <div className="pt-3 mt-2 border-t-2 border-[#111111] flex justify-between items-baseline">
                          <span className="text-[13px] font-bold uppercase tracking-[0.04em] text-[#111111]">
                            Total Proforma
                          </span>
                          <span className="font-mono font-bold text-[19px] text-[#111111] tabular-nums tracking-[-0.02em]">
                            {formatFCFA(quote.totalAmount)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 5. Signatures légères */}
                    <div className="mt-12 grid grid-cols-2 gap-12 text-[12.5px] text-neutral-500 items-end">
                      <div className="space-y-12">
                        <div className="font-medium text-neutral-700">
                          Bon pour accord (Client)
                        </div>
                        <div className="border-b border-neutral-300 w-48" />
                      </div>
                      <div className="sm:text-right flex flex-col sm:items-end">
                        <div className="font-medium text-neutral-700">
                          Pour {quoteCompanyLabel}
                        </div>
                        {showStamp && companyInfo.stampUrl ? (
                          <div className="relative mt-2 flex flex-col sm:items-end">
                            <img
                              src={companyInfo.stampUrl}
                              alt={`Cachet et signature ${quoteCompanyLabel}`}
                              className="h-28 sm:h-32 w-auto object-contain mix-blend-multiply select-none pointer-events-none -mb-3"
                            />
                            <div className="border-b border-neutral-300 w-48" />
                          </div>
                        ) : (
                          <div className="mt-12 border-b border-neutral-300 w-48" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 6. Pied de page discret */}
                  <div className="mt-10 pt-4 border-t border-neutral-200 text-center text-[11px] text-neutral-500 space-y-1 leading-relaxed">
                    <p>
                      {[
                        quoteCompanyLabel,
                        companyInfo.ninea ? `NINEA ${companyInfo.ninea}` : '',
                        companyInfo.rc ? `RC ${companyInfo.rc}` : '',
                        companyInfo.bankInfo || '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="text-neutral-500">
                      {companyInfo.invoiceFooter || 'Offre proforma valable 30 jours.'}
                    </p>
                  </div>
                </div>
              );
            })()
          ) : (
            /* ============================================================== */
            /* MODÈLE TICKET COMPACT (80mm)                                  */
            /* ============================================================== */
            <div
              id="printable-ticket-quote"
              className="mx-auto bg-white text-black border border-slate-300 shadow-sm p-5 max-w-[380px] w-full font-sans font-semibold text-[13px] leading-snug print:border-none print:shadow-none print:p-1"
            >
              <div className="text-center pb-3 border-b-2 border-dashed border-black">
                <h2 className="font-black text-lg uppercase text-black">{quoteCompanyLabel}</h2>
                <p className="text-xs font-extrabold text-black">{quote.warehouseName}</p>
                {companyInfo.phone && <p className="text-xs font-bold text-black">Tél : {companyInfo.phone}</p>}
                <div className="mt-2 py-1 border-2 border-black text-black font-black text-xs uppercase tracking-wide">
                  FACTURE DEVIS / PROFORMA
                </div>
                <p className="font-black font-mono text-sm mt-1.5 text-black">N° {quote.quoteNumber}</p>
                <p className="text-xs font-bold text-black">Date : {formatDate(quote.date)}</p>
              </div>

              <div className="py-2.5 border-b-2 border-dashed border-black text-xs space-y-0.5 text-black">
                <p className="font-bold">Client : <strong className="font-black">{quote.customerName}</strong></p>
                {quote.customerPhone && <p className="font-bold">Tél : <strong className="font-extrabold">{quote.customerPhone}</strong></p>}
                <p className="font-bold">Conseiller : <strong className="font-extrabold">{quote.createdByName}</strong></p>
                <p className="font-bold">Validité : <strong className="font-extrabold">jusqu'au {quote.validUntil}</strong></p>
              </div>

              <div className="py-2.5 border-b-2 border-dashed border-black space-y-2.5">
                {quote.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between items-start gap-2 pb-1.5 border-b border-dotted border-black last:border-b-0 last:pb-0">
                    <div className="flex-1 min-w-0">
                      <span className="font-black font-mono text-[13px] text-black block">{it.mainReference}</span>
                      <span className="text-xs font-bold text-black block leading-snug">{it.designation}</span>
                      <span className="text-xs font-bold text-black block mt-0.5">
                        {it.quantity} {it.unit} × {formatFCFA(it.unitPrice)}
                        {it.discountPercent > 0 && ` (-${it.discountPercent}%)`}
                      </span>
                    </div>
                    <span className="font-black font-mono text-[13px] text-black shrink-0 whitespace-nowrap">
                      {formatFCFA(it.totalLine)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="py-2.5 space-y-1.5 text-xs text-black">
                <div className="flex justify-between font-bold">
                  <span>Sous-total :</span>
                  <span className="font-mono font-extrabold">{formatFCFA(quote.subtotal)}</span>
                </div>
                {quote.totalDiscount > 0 && (
                  <div className="flex justify-between font-extrabold text-black">
                    <span>Remise :</span>
                    <span className="font-mono font-black">-{formatFCFA(quote.totalDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-black text-base pt-1.5 border-t-2 border-black">
                  <span>NET À PAYER :</span>
                  <span className="font-mono font-black">{formatFCFA(quote.totalAmount)}</span>
                </div>
              </div>

              <div className="text-center pt-3 border-t-2 border-dashed border-black text-xs font-bold text-black space-y-0.5">
                <p>Devis valable 30 jours.</p>
                <p className="font-black text-[13px]">Merci pour votre confiance !</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
