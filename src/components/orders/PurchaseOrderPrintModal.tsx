import React, { useState } from 'react';
import { SupplierOrder } from '../../types';
import { formatAmount, formatDate } from '../../utils/formatters';
import { downloadElementAsPdf, printElementById } from '../../utils/pdfExporter';
import { Printer, X, Download, Building2, Calendar, FileText, CheckCircle2 } from 'lucide-react';

import { useStock } from '../../context/StockContext';
import { getCompanyDisplayName } from '../../utils/companyDisplay';

interface PurchaseOrderPrintModalProps {
  order: SupplierOrder | null;
  onClose: () => void;
}

export const PurchaseOrderPrintModal: React.FC<PurchaseOrderPrintModalProps> = ({
  order,
  onClose,
}) => {
  const { companyInfo } = useStock();
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [showStamp, setShowStamp] = useState(true);

  if (!order) return null;

  const poCompanyLabel = getCompanyDisplayName(companyInfo, 'quotesAndOrders', 'WKRLI');

  const handlePrint = () => {
    printElementById('printable-po', 'A4');
  };

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      await downloadElementAsPdf('printable-po', `Bon_Commande_${order.orderNumber}`, 'A4');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden print:max-h-none print:shadow-none print:border-none print:w-full">
        {/* Top Action Bar (Hidden on print) */}
        <div className="px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between print:hidden">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-amber-400" />
            <div>
              <span className="text-sm font-bold block">Bon de Commande Fournisseur</span>
              <span className="text-xs text-slate-300 font-mono">{order.orderNumber}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {companyInfo.stampUrl && (
              <button
                type="button"
                onClick={() => setShowStamp((v) => !v)}
                className={`px-2.5 py-1.5 font-semibold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 border cursor-pointer ${
                  showStamp
                    ? 'bg-sky-500/20 text-sky-200 border-sky-400/40 hover:bg-sky-500/30'
                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                }`}
                title="Afficher ou masquer le cachet et la signature sur ce bon de commande"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{showStamp ? 'Cachet activé' : 'Sans cachet'}</span>
              </button>
            )}
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimer</span>
            </button>
            <button
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              title="Télécharger directement le fichier PDF"
            >
              <Download className="w-4 h-4" />
              <span>{isDownloadingPdf ? 'Génération...' : 'Télécharger PDF'}</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Viewport on Screen */}
        <div className="overflow-y-auto max-h-[82vh] print:max-h-none print:overflow-visible">
          {/* Printable Document Body */}
          <div
            id="printable-po"
            className="p-8 sm:p-12 print:p-6 text-[#111111] space-y-7 bg-white font-sans"
          >
          {/* Header */}
          <div className="flex justify-between items-start border-b border-neutral-200 pb-6 gap-6">
            <div>
              <div className="flex items-center gap-3">
                {companyInfo.logoUrl ? (
                  <img
                    src={companyInfo.logoUrl}
                    alt={poCompanyLabel}
                    className="w-11 h-11 object-contain border border-neutral-200 bg-white p-0.5 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 bg-amber-500 text-[#111111] font-bold text-sm flex items-center justify-center shrink-0">
                    {companyInfo.shortName || companyInfo.name?.slice(0, 4).toUpperCase() || 'WKRLI'}
                  </div>
                )}
                <div>
                  <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[#111111] leading-tight">
                    {poCompanyLabel}
                  </h1>
                  {companyInfo.slogan && (
                    <p className="text-[12.5px] text-neutral-500 mt-0.5">
                      {companyInfo.slogan}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-[12.5px] text-neutral-600 mt-3 space-y-0.5 leading-relaxed">
                <p>{companyInfo.address}</p>
                {(companyInfo.ninea || companyInfo.rc) && (
                  <p className="text-[11.5px] font-mono text-neutral-500">
                    {companyInfo.ninea ? `NINEA : ${companyInfo.ninea}` : ''}
                    {companyInfo.ninea && companyInfo.rc ? ' · ' : ''}
                    {companyInfo.rc ? `RC : ${companyInfo.rc}` : ''}
                  </p>
                )}
                <p>
                  Tél : {companyInfo.phone}
                  {companyInfo.email ? ` · ${companyInfo.email}` : ''}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-[#111111] leading-none">
                BON DE COMMANDE
              </div>
              <div className="text-[14px] font-mono font-semibold text-amber-700 mt-1.5 tabular-nums">
                {order.orderNumber}
              </div>
              <p className="text-[12.5px] text-neutral-500 mt-2">
                Émis le : <span className="font-mono font-medium text-[#111111] tabular-nums">{formatDate(order.date)}</span>
              </p>
              {order.expectedDeliveryDate && (
                <p className="text-[12.5px] text-neutral-500">
                  Livraison souhaitée : <span className="font-mono font-medium text-[#111111] tabular-nums">{order.expectedDeliveryDate}</span>
                </p>
              )}
            </div>
          </div>

          {/* Supplier & Destination Warehouses Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-[13px]">
            <div className="p-4 border border-neutral-200 bg-neutral-50/70">
              <span className="font-semibold uppercase tracking-[0.06em] text-neutral-500 block text-[11px] mb-1.5">
                Fournisseur
              </span>
              <p className="font-bold text-[15px] text-[#111111]">{order.supplierName}</p>
              {order.supplierContact && <p className="text-[12.5px] text-neutral-600 mt-1">Contact : {order.supplierContact}</p>}
              {order.supplierEmail && <p className="text-[12.5px] text-neutral-600">Email : {order.supplierEmail}</p>}
            </div>

            <div className="p-4 border border-neutral-200 bg-neutral-50/70">
              <span className="font-semibold uppercase tracking-[0.06em] text-neutral-500 block text-[11px] mb-1.5">
                Lieu de Livraison / Réception
              </span>
              <p className="font-bold text-[15px] text-[#111111] flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-amber-600 shrink-0" />
                {order.targetWarehouseName}
              </p>
              <p className="text-[12.5px] text-neutral-600 mt-1">Émis par : {order.createdByName}</p>
              <p className="text-[12.5px] text-neutral-600">Statut : <strong className="font-mono">{order.status}</strong></p>
            </div>
          </div>

          {/* Items Table */}
          <div>
            <table className="w-full text-left text-[13px] border-collapse">
              <thead>
                <tr className="border-b-2 border-[#111111] text-[11.5px] font-bold uppercase tracking-[0.04em] text-neutral-600">
                  <th className="py-2.5 px-2 w-10 text-center bg-transparent">#</th>
                  <th className="py-2.5 px-2 bg-transparent">Référence</th>
                  <th className="py-2.5 px-2 bg-transparent">Désignation &amp; Marque</th>
                  <th className="py-2.5 px-2 text-right bg-transparent">Qté</th>
                  <th className="py-2.5 px-2 text-right bg-transparent">P.U. Achat</th>
                  <th className="py-2.5 px-2 text-right bg-transparent">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {order.items.map((item, idx) => (
                  <tr key={item.id}>
                    <td className="py-3 px-2 text-center text-neutral-500 font-mono text-[12px] tabular-nums">{idx + 1}</td>
                    <td className="py-3 px-2 font-mono text-[12.5px] font-semibold text-[#111111] tabular-nums">{item.mainReference}</td>
                    <td className="py-3 px-2">
                      <div className="font-medium text-[#111111] leading-snug">{item.designation}</div>
                      {item.brand && <div className="text-[11.5px] text-neutral-500 mt-0.5">{item.brand}</div>}
                    </td>
                    <td className="py-3 px-2 text-right font-mono text-[12.5px] font-semibold text-[#111111] tabular-nums whitespace-nowrap">
                      {item.quantityOrdered}{' '}
                      <span className="font-sans text-[11px] text-neutral-500 font-normal">{item.unit}</span>
                    </td>
                    <td className="py-3 px-2 text-right font-mono text-[12.5px] text-neutral-700 tabular-nums whitespace-nowrap">
                      {formatAmount(item.purchasePrice)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono text-[13px] font-semibold text-[#111111] tabular-nums whitespace-nowrap">
                      {formatAmount(item.lineTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals & Notes */}
          <div className="flex flex-col sm:flex-row justify-between items-start gap-8 pt-4 border-t border-neutral-200">
            <div className="flex-1 text-[12.5px] text-neutral-600 space-y-2 max-w-md">
              {order.notes && (
                <div className="p-3 bg-amber-50/60 border border-amber-200/70 text-amber-950">
                  <span className="font-semibold block mb-0.5">Instructions logistiques :</span>
                  {order.notes}
                </div>
              )}
              <p className="text-[11.5px] text-neutral-500 leading-relaxed">
                Ce bon de commande engage notre société sous réserve de conformité des références et des spécifications techniques à la livraison. Tout colis endommagé ou non conforme sera refusé.
              </p>
            </div>

            <div className="w-full sm:w-80 text-[13px] space-y-2 shrink-0">
              <div className="flex justify-between text-neutral-600">
                <span>Sous-total articles</span>
                <span className="font-mono font-medium text-[#111111] tabular-nums">
                  {formatAmount(order.items.reduce((s, it) => s + it.lineTotal, 0))}
                </span>
              </div>
              {order.additionalFees > 0 && (
                <div className="flex justify-between text-neutral-600">
                  <span>Frais transport / Douane</span>
                  <span className="font-mono font-medium text-[#111111] tabular-nums">
                    {formatAmount(order.additionalFees)}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-3 mt-2 border-t-2 border-[#111111]">
                <span className="text-[13px] font-bold uppercase tracking-[0.04em] text-[#111111]">
                  Total Commande
                </span>
                <span className="font-mono font-bold text-[19px] text-[#111111] tabular-nums tracking-[-0.02em]">
                  {formatAmount(order.totalAmount)}
                </span>
              </div>
            </div>
          </div>

          {/* Signatures */}
          <div className="pt-8 grid grid-cols-2 gap-10 text-[12.5px]">
            <div className="space-y-12">
              <div>
                <span className="font-semibold text-[#111111] block">Visa / Signature Fournisseur</span>
                <span className="text-[11px] text-neutral-500">Accusé de réception, date et cachet</span>
              </div>
              <div className="border-b border-neutral-300 w-52" />
            </div>
            <div className={`${showStamp && companyInfo.stampUrl ? 'space-y-2' : 'space-y-12'} sm:text-right flex flex-col sm:items-end`}>
              <div>
                <span className="font-semibold text-[#111111] block">Approvisionnements — {poCompanyLabel}</span>
                <span className="text-[11px] text-neutral-500">{order.createdByName} · Direction Logistique</span>
              </div>
              {showStamp && companyInfo.stampUrl && (
                <img
                  src={companyInfo.stampUrl}
                  alt={`Cachet et signature ${poCompanyLabel}`}
                  className="h-24 sm:h-28 w-auto object-contain mix-blend-multiply select-none pointer-events-none -mb-3"
                />
              )}
              <div className="border-b border-neutral-300 w-52" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  );
};
