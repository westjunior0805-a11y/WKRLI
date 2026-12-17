import React, { useMemo, useState } from 'react';
import { Sale, Warehouse } from '../../types';
import { formatFCFA, formatDateTime, formatDate } from '../../utils/formatters';
import {
  getSaleReturnBreakdown,
  getNetSaleAmount,
  getEffectiveSaleItems,
  computeEffectiveSaleCreditMap,
  getEffectiveSaleCreditInfo,
} from '../../utils/customerAccount';
import { downloadElementAsPdf, printElementById } from '../../utils/pdfExporter';
import {
  Printer,
  Download,
  X,
  Truck,
  CheckCircle2,
  FileCheck,
  MapPin,
  FileText,
  User,
  Phone,
  Mail,
} from 'lucide-react';
import { useStock } from '../../context/StockContext';
import { getCompanyDisplayName } from '../../utils/companyDisplay';

interface ReceiptModalProps {
  sale: Sale | null;
  onClose: () => void;
  initialFormat?: 'THERMAL' | 'A4' | 'BL';
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  onClose,
  initialFormat = 'A4',
}) => {
  const { getWarehouseById, articles, companyInfo, payments, customers, sales } = useStock();
  const [format, setFormat] = useState<'THERMAL' | 'A4' | 'BL'>(initialFormat);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [showStamp, setShowStamp] = useState<boolean>(true);

  const saleCreditMap = useMemo(
    () => computeEffectiveSaleCreditMap(customers, sales, payments),
    [customers, sales, payments]
  );

  if (!sale) return null;

  const invoiceCompanyLabel = getCompanyDisplayName(companyInfo, 'invoicesAndReceipts', 'WKRLI');
  const ticketCompanyLabel = getCompanyDisplayName(
    companyInfo,
    format === 'BL' ? 'quotesAndOrders' : 'invoicesAndReceipts',
    'WKRLI'
  );

  const creditInfo = getEffectiveSaleCreditInfo(sale, saleCreditMap);
  const effective = getEffectiveSaleItems(sale);
  const warehouse: Warehouse | undefined = getWarehouseById(sale.warehouseId);
  const salePayments = payments.filter((p) => p.saleId === sale.id && p.amount > 0);
  const formatMethodLabel = (method: string) => {
    switch (method) {
      case 'ESPECES':
        return 'Espèces';
      case 'WAVE':
        return 'Wave';
      case 'ORANGE_MONEY':
        return 'Orange Money';
      case 'CARTE':
        return 'Carte / Virement';
      case 'VIREMENT':
        return 'Virement';
      case 'CHEQUE':
        return 'Chèque';
      case 'DIRECTION':
        return 'Direction / Boss (Hors caisse)';
      case 'CREDIT':
        return 'Crédit';
      default:
        return method;
    }
  };

  const handlePrint = () => {
    const targetId = format === 'A4' ? 'printable-a4-invoice' : 'printable-receipt';
    printElementById(targetId, format === 'A4' ? 'A4' : 'TICKET_80MM');
  };

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      const targetId = format === 'A4' ? 'printable-a4-invoice' : 'printable-receipt';
      const prefix = format === 'BL' ? 'BL' : format === 'A4' ? 'Facture' : 'Ticket';
      await downloadElementAsPdf({
        elementId: targetId,
        filename: `${prefix}_${sale.receiptNumber}.pdf`,
        format: format === 'A4' ? 'A4' : 'TICKET',
      });
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto print:p-0 print:bg-white print:static">
      <div
        className={`bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-4 flex flex-col max-h-[92vh] w-full transition-all print:max-h-none print:shadow-none print:border-none print:w-full print:rounded-none ${
          format === 'A4' ? 'max-w-4xl' : 'max-w-2xl'
        }`}
      >
        {/* Modal Controls Top Bar (Hidden when printing) */}
        <div className="px-6 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Printer className="w-4 h-4 text-white" />
              <span>
                {format === 'BL'
                  ? `Bon de Livraison BL-${sale.receiptNumber}`
                  : format === 'A4'
                  ? `Facture Vente A4 — ${sale.receiptNumber}`
                  : `Ticket Caisse — ${sale.receiptNumber}`}
              </span>
            </h3>

            {/* Format switch */}
            <div className="inline-flex p-0.5 bg-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setFormat('A4')}
                className={`px-2.5 py-1 rounded-md transition-colors font-semibold cursor-pointer ${
                  format === 'A4' ? 'bg-amber-500 text-slate-950 font-bold shadow-2xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                Facture A4
              </button>
              <button
                type="button"
                onClick={() => setFormat('THERMAL')}
                className={`px-2.5 py-1 rounded-md transition-colors font-semibold cursor-pointer ${
                  format === 'THERMAL' ? 'bg-amber-500 text-slate-950 font-bold shadow-2xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                Ticket 80mm
              </button>
              <button
                type="button"
                onClick={() => setFormat('BL')}
                className={`px-2.5 py-1 rounded-md transition-colors font-semibold cursor-pointer ${
                  format === 'BL' ? 'bg-amber-500 text-slate-950 font-bold shadow-2xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                Bon Livraison (BL)
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {companyInfo.stampUrl && format !== 'THERMAL' && (
              <button
                type="button"
                onClick={() => setShowStamp((prev) => !prev)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                  showStamp
                    ? 'bg-slate-800 text-amber-300 border-amber-400/50 hover:bg-slate-700'
                    : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-white'
                }`}
                title="Afficher ou masquer le cachet et la signature sur ce document"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{showStamp ? 'Cachet activé' : 'Sans cachet'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              title="Télécharger directement le fichier PDF"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isDownloadingPdf ? 'Génération...' : 'Télécharger PDF'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimer</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-bold text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              title="Fermer la facture et préparer une nouvelle vente"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Nouvelle vente</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Document Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/50 flex justify-center print:p-0 print:bg-white print:overflow-visible">
          {format === 'A4' ? (
            /* ============================================================== */
            /* FACTURE A4 — MISE EN PAGE ÉPURÉE & LISIBLE                     */
            /* ============================================================== */
            (() => {
              const rb = getSaleReturnBreakdown(sale);
              const netTotal = getNetSaleAmount(sale);
              const hasItemDiscount = effective.activeItems.some((it) => (it.discountAmount || 0) > 0);
              const activeDiscount = Math.max(0, effective.activeSubtotal - netTotal);
              const hasReturns =
                effective.returnedItemsSummary.length > 0 || rb.totalReturned > 0;
              const showSubtotalBreakdown = activeDiscount > 0;
              const paymentStatusLabel =
                sale.status === 'CANCELLED'
                  ? 'Annulée'
                  : sale.status === 'REFUNDED'
                  ? 'Retournée / Remboursée'
                  : creditInfo.effectivePaymentStatus === 'PAID'
                  ? 'Payée'
                  : creditInfo.effectivePaid > 0
                  ? 'Paiement partiel'
                  : 'Non réglée';

              return (
                <div
                  id="printable-a4-invoice"
                  className="mx-auto bg-white text-[#111111] border border-neutral-200 shadow-sm px-10 py-10 sm:px-14 sm:py-12 w-full max-w-[210mm] min-h-[297mm] flex flex-col justify-between font-sans print:border-none print:shadow-none print:px-8 print:py-8 print:m-0 print:w-full print:max-w-none"
                >
                  <div>
                    {/* 1. En-tête épuré : Société à gauche, Facture & Références à droite */}
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-8 pb-7 border-b border-neutral-200">
                      {/* Société */}
                      <div className="space-y-2.5 max-w-sm">
                        <div className="flex items-center gap-3">
                          {companyInfo.logoUrl && (
                            <img
                              src={companyInfo.logoUrl}
                              alt={invoiceCompanyLabel}
                              className="h-11 w-auto max-w-[120px] object-contain shrink-0"
                            />
                          )}
                          <div>
                            <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[#111111] leading-tight">
                              {invoiceCompanyLabel}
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

                      {/* Titre & Métadonnées essentielles */}
                      <div className="sm:text-right shrink-0 space-y-3">
                        <div>
                          <div className="font-display text-[26px] font-extrabold tracking-[-0.03em] text-[#111111] leading-none">
                            FACTURE
                          </div>
                          <div className="text-[14px] font-mono font-semibold text-amber-700 mt-1.5 tabular-nums">
                            N° {sale.receiptNumber}
                          </div>
                        </div>

                        <dl className="text-[12.5px] space-y-1 text-neutral-600">
                          <div className="flex sm:justify-end gap-2">
                            <dt className="text-neutral-500">Date</dt>
                            <dd className="font-mono font-medium text-[#111111] tabular-nums">
                              {formatDate(sale.date)}
                            </dd>
                          </div>
                          {(warehouse?.name || sale.warehouseName) && (
                            <div className="flex sm:justify-end gap-2">
                              <dt className="text-neutral-500">Point de vente</dt>
                              <dd className="font-semibold text-[#111111]">
                                {warehouse?.name || sale.warehouseName}
                              </dd>
                            </div>
                          )}
                          <div className="flex sm:justify-end gap-2">
                            <dt className="text-neutral-500">Statut</dt>
                            <dd
                              className={`font-semibold ${
                                sale.status === 'CANCELLED' || sale.status === 'REFUNDED'
                                  ? 'text-rose-700'
                                  : creditInfo.effectivePaymentStatus === 'PAID'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {paymentStatusLabel}
                            </dd>
                          </div>
                        </dl>
                      </div>
                    </div>

                    {/* 2. Destinataire & Mode de règlement (sans cadres lourds) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 py-6 border-b border-neutral-100 text-[13px]">
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
                          Facturé à
                        </div>
                        <div className="text-[15px] font-bold text-[#111111] tracking-[-0.01em]">
                          {sale.customerName}
                        </div>
                        {sale.customerPhone && (
                          <div className="text-[12.5px] font-mono text-neutral-600 tabular-nums">
                            {sale.customerPhone}
                          </div>
                        )}
                      </div>

                      <div className="sm:text-right space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
                          Règlement
                        </div>
                        {salePayments.length > 0 ? (
                          <div className="space-y-0.5 text-[13px] text-neutral-700">
                            {salePayments.map((p) => (
                              <div key={p.id}>
                                <span className="font-semibold text-[#111111]">
                                  {formatMethodLabel(p.method)}
                                </span>
                                {salePayments.length > 1 && (
                                  <span className="font-mono text-neutral-600 ml-1.5 tabular-nums">
                                    · {formatFCFA(p.amount)}
                                  </span>
                                )}
                                {p.reference && (
                                  <span className="text-[12px] font-mono text-neutral-500 ml-1">
                                    ({p.reference})
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-neutral-600">À régler</div>
                        )}
                      </div>
                    </div>

                    {/* 3. Tableau des articles — ouvert, aéré, sans bordures verticales */}
                    <div className="pt-6">
                      <table className="w-full text-left text-[13px] border-collapse">
                        <thead>
                          <tr className="border-b-2 border-[#111111] text-[11.5px] font-bold uppercase tracking-[0.04em] text-neutral-600">
                            <th className="py-2.5 pr-3 w-36 bg-transparent">Référence</th>
                            <th className="py-2.5 px-2 bg-transparent">Désignation</th>
                            <th className="py-2.5 px-2 text-right w-18 bg-transparent">Qté</th>
                            <th className="py-2.5 px-2 text-right w-30 bg-transparent">P.U.</th>
                            {hasItemDiscount && (
                              <th className="py-2.5 px-2 text-right w-24 bg-transparent">Remise</th>
                            )}
                            <th className="py-2.5 pl-3 text-right w-34 bg-transparent">Montant</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {effective.activeItems.length === 0 ? (
                            <tr>
                              <td
                                colSpan={hasItemDiscount ? 6 : 5}
                                className="py-5 text-center text-[12.5px] italic text-neutral-500"
                              >
                                Toutes les pièces de cette facture ont fait l&apos;objet d&apos;un retour.
                              </td>
                            </tr>
                          ) : (
                            effective.activeItems.map((item, idx) => (
                              <tr key={`${item.articleId}-${item.originalIndex}-${idx}`}>
                                <td className="py-3 pr-3 font-mono text-[12.5px] font-semibold text-[#111111] align-top tabular-nums">
                                  {item.mainReference}
                                </td>
                                <td className="py-3 px-2 align-top">
                                  <div className="font-medium text-[#111111] leading-snug">
                                    {item.designation}
                                  </div>
                                  {(() => {
                                    const art = articles.find((a) => a.id === item.articleId);
                                    const desc = art?.description || art?.notes;
                                    return desc ? (
                                      <div className="text-[11px] text-neutral-600 leading-snug mt-0.5">
                                        {desc}
                                      </div>
                                    ) : null;
                                  })()}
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
                                    {item.discountAmount > 0
                                      ? `-${formatFCFA(item.discountAmount)}`
                                      : '—'}
                                  </td>
                                )}
                                <td className="py-3 pl-3 text-right font-mono text-[13px] font-semibold text-[#111111] tabular-nums align-top whitespace-nowrap">
                                  {formatFCFA(item.totalLine)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>

                      {/* Mention discrète des pièces retournées (déduites) */}
                      {effective.returnedItemsSummary.length > 0 && (
                        <div className="mt-4 p-3 bg-neutral-50 border border-neutral-200 text-[11.5px] text-neutral-600 space-y-1">
                          <div className="font-semibold uppercase tracking-[0.04em] text-[10.5px] text-neutral-700">
                            Pièces retournées (déduites de la facture)
                          </div>
                          {effective.returnedItemsSummary.map((retItem, rIdx) => (
                            <div
                              key={`${retItem.articleId}-${rIdx}`}
                              className="flex justify-between gap-3"
                            >
                              <span className="truncate">
                                <strong className="font-mono text-[#111111]">
                                  {retItem.quantity}x {retItem.mainReference}
                                </strong>{' '}
                                — {retItem.designation}
                                {retItem.returnNumbers.length > 0
                                  ? ` (${retItem.returnNumbers.join(', ')})`
                                  : ''}
                              </span>
                              <span className="font-mono text-rose-700 shrink-0 tabular-nums">
                                -{formatFCFA(retItem.totalRefund)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 4. Récapitulatif financier & Observations */}
                    <div className="mt-8 pt-6 border-t border-neutral-200 flex flex-col sm:flex-row justify-between items-start gap-8">
                      {/* Notes discrètes */}
                      <div className="flex-1 text-[12.5px] text-neutral-600 space-y-2 max-w-sm">
                        {sale.notes && (
                          <div>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500 mb-1">
                              Observations
                            </div>
                            <p className="text-neutral-700 leading-relaxed">{sale.notes}</p>
                          </div>
                        )}
                        {hasReturns && (
                          <div className="text-[11.5px] text-neutral-500 space-y-0.5 pt-1">
                            <div>
                              Facture initiale : <span className="font-mono tabular-nums">{formatFCFA(sale.totalAmount)}</span>
                            </div>
                            {rb.reimbursedAmount > 0 && (
                              <div className="text-rose-700">
                                Retour remboursé : <span className="font-mono tabular-nums">-{formatFCFA(rb.reimbursedAmount)}</span>
                              </div>
                            )}
                            {rb.avoirAmount > 0 && (
                              <div>
                                Retour en avoir : <span className="font-mono tabular-nums">-{formatFCFA(rb.avoirAmount)}</span>
                              </div>
                            )}
                            {rb.debtDeductedAmount > 0 && (
                              <div className="text-amber-800">
                                Retour déduit créance : <span className="font-mono tabular-nums">-{formatFCFA(rb.debtDeductedAmount)}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Totaux alignés à droite */}
                      <div className="w-full sm:w-80 text-[13px] space-y-2 shrink-0">
                        {showSubtotalBreakdown && (
                          <div className="flex justify-between text-neutral-600">
                            <span>Sous-total</span>
                            <span className="font-mono tabular-nums text-[#111111]">
                              {formatFCFA(effective.activeSubtotal)}
                            </span>
                          </div>
                        )}

                        {activeDiscount > 0 && (
                          <div className="flex justify-between text-neutral-600">
                            <span>Remise</span>
                            <span className="font-mono tabular-nums text-[#111111]">
                              -{formatFCFA(activeDiscount)}
                            </span>
                          </div>
                        )}

                        {/* Total Net à Payer */}
                        <div className="pt-3 mt-2 border-t-2 border-[#111111] flex justify-between items-baseline">
                          <span className="text-[13px] font-bold uppercase tracking-[0.04em] text-[#111111]">
                            Total Net TTC
                          </span>
                          <span className="font-mono font-bold text-[19px] text-[#111111] tabular-nums tracking-[-0.02em]">
                            {formatFCFA(netTotal)}
                          </span>
                        </div>

                        <div className="pt-1.5 space-y-1 text-[12.5px] text-neutral-600">
                          <div className="flex justify-between">
                            <span>Montant réglé</span>
                            <span className="font-mono font-medium text-[#111111] tabular-nums">
                              {formatFCFA(creditInfo.effectivePaid)}
                            </span>
                          </div>
                          {creditInfo.effectiveRemainingDue > 0 && (
                            <div className="flex justify-between font-bold text-amber-800 pt-1">
                              <span>Reste à payer</span>
                              <span className="font-mono tabular-nums">
                                {formatFCFA(creditInfo.effectiveRemainingDue)}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 5. Zone signatures légère et ouverte */}
                    <div className="mt-12 grid grid-cols-2 gap-12 text-[12.5px] text-neutral-500 items-end">
                      <div className="space-y-12">
                        <div className="font-medium text-neutral-700">Signature du client</div>
                        <div className="border-b border-neutral-300 w-48" />
                      </div>
                      <div className="sm:text-right flex flex-col sm:items-end">
                        <div className="font-medium text-neutral-700">
                          Cachet &amp; signature ({invoiceCompanyLabel})
                        </div>
                        {showStamp && companyInfo.stampUrl ? (
                          <div className="relative mt-2 flex flex-col sm:items-end">
                            <img
                              src={companyInfo.stampUrl}
                              alt={`Cachet et signature ${invoiceCompanyLabel}`}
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

                  {/* 6. Pied de page discret (2 lignes max) */}
                  <div className="mt-10 pt-4 border-t border-neutral-200 text-center text-[11px] text-neutral-500 space-y-1 leading-relaxed">
                    <p>
                      {[
                        invoiceCompanyLabel,
                        companyInfo.ninea ? `NINEA ${companyInfo.ninea}` : '',
                        companyInfo.rc ? `RC ${companyInfo.rc}` : '',
                        companyInfo.bankInfo || '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="text-neutral-500">
                      {companyInfo.invoiceFooter || 'Merci pour votre confiance.'}
                    </p>
                  </div>
                </div>
              );
            })()
          ) : (
            /* ============================================================== */
            /* TICKET CAISSE (80mm) & BON DE LIVRAISON (BL)                   */
            /* ============================================================== */
            <div
              id="printable-receipt"
              className={`bg-white text-black shadow-sm border border-slate-300 p-5 sm:p-6 transition-all font-sans font-semibold leading-snug ${
                format === 'THERMAL' ? 'max-w-[380px] w-full text-[13px]' : 'max-w-[500px] w-full text-[13px]'
              }`}
            >
              {/* Store Header */}
              <div className="text-center pb-3.5 border-b-2 border-dashed border-black">
                <div className="flex items-center justify-center gap-2 mb-1">
                  {companyInfo.logoUrl ? (
                    <img src={companyInfo.logoUrl} alt={ticketCompanyLabel} className="w-8 h-8 object-contain" />
                  ) : (
                    <Truck className="w-5 h-5 text-black stroke-[2.4]" />
                  )}
                  <span className="font-black text-lg tracking-tight uppercase text-black">
                    {ticketCompanyLabel}
                  </span>
                </div>
                <p className="font-extrabold text-sm text-black">
                  {warehouse?.name || sale.warehouseName}
                </p>
                {(companyInfo.address || warehouse?.location) && (
                  <p className="text-black font-bold text-xs">{companyInfo.address || warehouse?.location}</p>
                )}
                {(companyInfo.phone || warehouse?.phone) && (
                  <p className="text-black font-bold text-xs">Tél : {companyInfo.phone || warehouse?.phone}</p>
                )}
                {companyInfo.slogan && (
                  <div className="mt-1.5 text-[11px] font-bold text-black uppercase tracking-wide">
                    {companyInfo.slogan}
                  </div>
                )}
              </div>

              {/* Receipt metadata */}
              <div className="py-3 border-b-2 border-dashed border-black space-y-1 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-black font-bold">N° Reçu :</span>
                  <span className="font-black font-mono text-black">{sale.receiptNumber}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-black font-bold">Réf. Vente :</span>
                  <span className="font-extrabold font-mono text-black">{sale.id}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-black font-bold">Date & Heure :</span>
                  <span className="font-bold text-black">{formatDateTime(sale.date)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-black font-bold">Vendeur / Caissier :</span>
                  <span className="font-extrabold text-black">{sale.userName}</span>
                </div>
                <div className="flex justify-between gap-2 pt-1">
                  <span className="text-black font-bold">Client :</span>
                  <span className="font-black text-black text-right">{sale.customerName}</span>
                </div>
                {sale.customerPhone && (
                  <div className="flex justify-between gap-2 text-xs">
                    <span className="text-black font-bold">Tél Client :</span>
                    <span className="font-extrabold text-black">{sale.customerPhone}</span>
                  </div>
                )}
              </div>

              {/* Items List */}
              <div className="py-3 border-b-2 border-dashed border-black">
                <div className="font-black uppercase text-xs text-black mb-2 pb-1 border-b border-black flex justify-between">
                  <span>Désignation / Réf {format === 'BL' && '· Rayon'}</span>
                  <span>Total</span>
                </div>
                <div className="space-y-2.5">
                  {effective.activeItems.length === 0 ? (
                    <div className="text-xs italic text-center py-2 text-black">
                      Toutes les pièces de cette vente ont été retournées.
                    </div>
                  ) : (
                    effective.activeItems.map((it, idx) => {
                      const art = articles.find((a) => a.id === it.articleId);
                      const locText =
                        art?.defaultLocation ||
                        (art?.rack ? `${art.rack} ${art.shelf ? `· ${art.shelf}` : ''} ${art.bin ? `· ${art.bin}` : ''}` : null);
                      return (
                        <div key={`${it.articleId}-${it.originalIndex}-${idx}`} className="text-[13px] pb-1.5 border-b border-dotted border-black last:border-b-0 last:pb-0">
                          <div className="flex justify-between items-start gap-2">
                            <div className="flex-1 min-w-0">
                              <span className="font-black text-black font-mono block text-[13px]">
                                {it.mainReference}
                              </span>
                              <span className="text-black font-bold text-xs block leading-snug">{it.designation}</span>
                              {(art?.description || art?.notes) && (
                                <span className="text-black text-[11px] block leading-snug">
                                  {art.description || art.notes}
                                </span>
                              )}

                              {/* Shelf location for BL picker */}
                              {format === 'BL' && (
                                <div className="inline-flex items-center gap-1 my-0.5 px-1.5 py-0.5 rounded border border-black text-black font-mono text-[11px] font-extrabold">
                                  <MapPin className="w-3 h-3 text-black stroke-[2.4]" />
                                  <span>{locText || 'Emplacement standard'}</span>
                                </div>
                              )}

                              <span className="text-black font-bold text-xs block mt-0.5">
                                {it.quantity} {it.unit} × {formatFCFA(it.unitPrice)}
                                {it.discountAmount > 0 && (
                                  <span className="font-extrabold ml-1">
                                    (Rem: -{formatFCFA(it.discountAmount)})
                                  </span>
                                )}
                              </span>
                            </div>
                            <span className="font-black font-mono text-black whitespace-nowrap text-[13px]">
                              {formatFCFA(it.totalLine)}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {effective.returnedItemsSummary.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-dotted border-black text-[11px] text-black space-y-0.5">
                    <div className="font-black uppercase">Retours déduits :</div>
                    {effective.returnedItemsSummary.map((ri, rIdx) => (
                      <div key={rIdx} className="flex justify-between gap-2">
                        <span className="truncate">
                          {ri.quantity}x {ri.mainReference}
                        </span>
                        <span className="font-mono font-extrabold shrink-0">
                          -{formatFCFA(ri.totalRefund)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Totals & Payments */}
              {(() => {
                const activeDiscount = Math.max(0, effective.activeSubtotal - creditInfo.netSaleAmount);
                return (
              <div className="py-3 border-b-2 border-dashed border-black space-y-1.5 text-xs">
                <div className="flex justify-between font-bold text-black">
                  <span>Sous-total articles :</span>
                  <span className="font-mono font-extrabold">{formatFCFA(effective.activeSubtotal)}</span>
                </div>
                {activeDiscount > 0 && (
                  <div className="flex justify-between text-black font-extrabold">
                    <span>Total remises accordées :</span>
                    <span className="font-mono font-black">-{formatFCFA(activeDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black text-black pt-1.5 border-t-2 border-black">
                  <span>NET À PAYER :</span>
                  <span className="font-mono font-black">{formatFCFA(creditInfo.netSaleAmount)}</span>
                </div>

                {/* Payments breakdown */}
                <div className="pt-2 text-xs text-black space-y-1">
                  {salePayments.length > 0 && (
                    <div className="space-y-0.5 pb-1 border-b border-dotted border-black">
                      {salePayments.map((p) => (
                        <div key={p.id} className="flex justify-between font-bold text-black">
                          <span>
                            Règlement ({formatMethodLabel(p.method)}):
                          </span>
                          <span className="font-mono font-extrabold">{formatFCFA(p.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex justify-between font-extrabold text-black">
                    <span>Montant encaissé :</span>
                    <span className="font-mono font-black">{formatFCFA(creditInfo.effectivePaid)}</span>
                  </div>
                  {creditInfo.effectiveRemainingDue > 0 && (
                    <div className="flex justify-between font-black text-[13px] text-black pt-0.5">
                      <span>SOLDE RESTANT DÛ :</span>
                      <span className="font-mono font-black">{formatFCFA(creditInfo.effectiveRemainingDue)}</span>
                    </div>
                  )}
                  {creditInfo.effectiveRemainingDue <= 0 && (
                    <div className="flex items-center gap-1.5 text-black font-black text-xs pt-1 uppercase">
                      <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
                      <span>Payé intégralement</span>
                    </div>
                  )}
                </div>
              </div>
                );
              })()}

              {/* Notes if any */}
              {sale.notes && (
                <div className="py-2 text-xs font-bold text-black border-b-2 border-dashed border-black">
                  Note : {sale.notes}
                </div>
              )}

              {/* BL Signature Boxes */}
              {format === 'BL' && (
                <div className="pt-4 pb-2 border-b-2 border-black grid grid-cols-2 gap-3 text-[11px]">
                  <div className="border-2 border-black rounded p-2 min-h-[88px] flex flex-col justify-between items-start">
                    <span className="font-black text-black uppercase">Magasin / Sortie :</span>
                    {showStamp && companyInfo.stampUrl ? (
                      <img
                        src={companyInfo.stampUrl}
                        alt={`Cachet ${ticketCompanyLabel}`}
                        className="h-16 w-auto object-contain mix-blend-multiply self-center my-0.5"
                      />
                    ) : (
                      <span className="text-black font-bold text-[10px]">Visa & Date</span>
                    )}
                  </div>
                  <div className="border-2 border-black rounded p-2 min-h-[88px] flex flex-col justify-between">
                    <span className="font-black text-black uppercase">Réception Client :</span>
                    <span className="text-black font-bold text-[10px]">Nom, Date & Signature</span>
                  </div>
                </div>
              )}

              {/* Legal / Non-tax Disclaimer */}
              <div className="pt-3.5 text-center text-xs text-black space-y-1">
                <p className="font-black text-black text-[13px]">
                  {format === 'BL' ? 'Matériel reçu en bon état conforme à la commande' : 'Merci de votre confiance !'}
                </p>
                <p className="font-bold leading-snug text-[11px] text-black">
                  * Justificatif commercial de délivrance de stock. Document interne non fiscal.
                </p>
                <p className="font-mono font-extrabold text-[11px] text-black pt-0.5">
                  {ticketCompanyLabel} - {formatDateTime(new Date().toISOString())}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
