import React from 'react';
import { Sale } from '../../types';
import { useStock } from '../../context/StockContext';
import { formatFCFA, formatDate } from '../../utils/formatters';
import { getEffectiveSaleItems } from '../../utils/customerAccount';
import { printElementById, downloadElementAsPdf } from '../../utils/pdfExporter';
import { getCompanyDisplayName } from '../../utils/companyDisplay';
import { Printer, X, FileCheck, Building2, User, MapPin, Download, CheckCircle2 } from 'lucide-react';

interface DeliveryNotePrintModalProps {
  sale: Sale | null;
  onClose: () => void;
}

export const DeliveryNotePrintModal: React.FC<DeliveryNotePrintModalProps> = ({
  sale,
  onClose,
}) => {
  const { articles, companyInfo } = useStock();
  const [isDownloadingPdf, setIsDownloadingPdf] = React.useState(false);
  const [showStamp, setShowStamp] = React.useState(true);

  if (!sale) return null;

  const blCompanyLabel = getCompanyDisplayName(companyInfo, 'quotesAndOrders', 'WKRLI');
  const effective = getEffectiveSaleItems(sale);

  const handlePrint = () => {
    printElementById('printable-delivery-note', 'A4');
  };

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      await downloadElementAsPdf('printable-delivery-note', `BL_${sale.receiptNumber || sale.id}`, 'A4');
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
            <FileCheck className="w-5 h-5 text-amber-400" />
            <div>
              <span className="text-sm font-bold block">Bon de Livraison Client (BL)</span>
              <span className="text-xs text-slate-300 font-mono">
                BL-{sale.receiptNumber || sale.id}
              </span>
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
                title="Afficher ou masquer le cachet et la signature sur ce bon de livraison"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{showStamp ? 'Cachet activé' : 'Sans cachet'}</span>
              </button>
            )}
            <button
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{isDownloadingPdf ? 'Génération...' : 'Télécharger PDF'}</span>
            </button>
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimer</span>
            </button>
            <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Viewport on Screen */}
        <div className="overflow-y-auto max-h-[82vh] print:max-h-none print:overflow-visible">
          {/* Printable Document Body */}
          <div
            id="printable-delivery-note"
            className="p-8 sm:p-12 print:p-6 text-[#111111] space-y-7 bg-white font-sans"
          >
          {/* Header */}
          <div className="flex justify-between items-start border-b border-neutral-200 pb-6 gap-6">
            <div>
              <div className="flex items-center gap-3">
                {companyInfo.logoUrl ? (
                  <img
                    src={companyInfo.logoUrl}
                    alt={blCompanyLabel}
                    className="w-12 h-12 object-contain border border-neutral-200 p-1 bg-white shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 bg-amber-500 text-[#111111] font-bold text-sm flex items-center justify-center shrink-0">
                    {companyInfo.shortName || companyInfo.name?.slice(0, 4).toUpperCase() || 'WKRLI'}
                  </div>
                )}
                <div>
                  <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[#111111] leading-tight">
                    {blCompanyLabel}
                  </h1>
                  <p className="text-[12.5px] text-neutral-500 mt-0.5">
                    {companyInfo.slogan || 'Bordereau de Livraison & Décharge Magasin'}
                  </p>
                </div>
              </div>
              <div className="text-[12.5px] text-neutral-600 mt-3 space-y-0.5 leading-relaxed">
                <p>{companyInfo.address}</p>
                <p>
                  Tél : {companyInfo.phone}
                  {companyInfo.email ? ` · ${companyInfo.email}` : ''}
                </p>
                {(companyInfo.ninea || companyInfo.rc) && (
                  <p className="text-[11.5px] text-neutral-500 font-mono">
                    {companyInfo.ninea ? `NINEA : ${companyInfo.ninea}` : ''}
                    {companyInfo.ninea && companyInfo.rc ? ' · ' : ''}
                    {companyInfo.rc ? `RC : ${companyInfo.rc}` : ''}
                  </p>
                )}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-[#111111] leading-none">
                BON DE LIVRAISON
              </div>
              <div className="text-[14px] font-mono font-semibold text-amber-700 mt-1.5 tabular-nums">
                BL-{sale.receiptNumber || sale.id}
              </div>
              <p className="text-[12.5px] text-neutral-500 mt-2">
                Date sortie : <span className="font-mono font-medium text-[#111111] tabular-nums">{formatDate(sale.date)}</span>
              </p>
              <p className="text-[12px] text-neutral-500">
                Réf. vente : <span className="font-mono text-neutral-700">{sale.id}</span>
              </p>
            </div>
          </div>

          {/* Customer & Warehouse */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-[13px]">
            <div className="p-4 border border-neutral-200 bg-neutral-50/70">
              <span className="font-semibold uppercase tracking-[0.06em] text-neutral-500 text-[11px] mb-1.5 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                Client / Destinataire
              </span>
              <p className="font-bold text-[15px] text-[#111111]">{sale.customerName || 'Client Comptoir'}</p>
              {sale.customerPhone && (
                <p className="text-[12.5px] font-mono text-neutral-600 mt-1 tabular-nums">
                  Tél : {sale.customerPhone}
                </p>
              )}
            </div>

            <div className="p-4 border border-neutral-200 bg-neutral-50/70">
              <span className="font-semibold uppercase tracking-[0.06em] text-neutral-500 text-[11px] mb-1.5 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" />
                Dépôt d'enlèvement
              </span>
              <p className="font-bold text-[15px] text-[#111111]">{sale.warehouseName}</p>
              <p className="text-[12.5px] text-neutral-600 mt-1">Expéditeur : {sale.userName}</p>
            </div>
          </div>

          {/* Items with Physical Locations in Warehouse */}
          <div>
            <table className="w-full text-left text-[13px] border-collapse">
              <thead>
                <tr className="border-b-2 border-[#111111] text-[11.5px] font-bold uppercase tracking-[0.04em] text-neutral-600">
                  <th className="py-2.5 px-2 w-10 text-center bg-transparent">#</th>
                  <th className="py-2.5 px-2 bg-transparent">Référence</th>
                  <th className="py-2.5 px-2 bg-transparent">Désignation</th>
                  <th className="py-2.5 px-2 bg-transparent">Emplacement</th>
                  <th className="py-2.5 px-2 text-right bg-transparent">Qté livrée</th>
                  <th className="py-2.5 px-2 text-center w-20 bg-transparent">Vérifié</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {effective.activeItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-5 text-center text-[12.5px] italic text-neutral-500">
                      Toutes les pièces de cette vente ont été retournées.
                    </td>
                  </tr>
                ) : (
                  effective.activeItems.map((item, idx) => {
                    const articleObj = articles.find((a) => a.id === item.articleId);
                    const location =
                      articleObj?.defaultLocation ||
                      (articleObj?.rack || articleObj?.shelf || articleObj?.bin
                        ? [
                            articleObj.rack ? `Rayon ${articleObj.rack}` : '',
                            articleObj.shelf ? `Étagère ${articleObj.shelf}` : '',
                            articleObj.bin ? `Case ${articleObj.bin}` : '',
                          ]
                            .filter(Boolean)
                            .join(' / ')
                        : 'Non renseigné');

                    return (
                      <tr key={`${item.articleId}-${item.originalIndex}-${idx}`}>
                        <td className="py-3 px-2 text-center text-neutral-500 font-mono text-[12px] tabular-nums">{idx + 1}</td>
                        <td className="py-3 px-2 font-mono text-[12.5px] font-semibold text-[#111111] tabular-nums">{item.mainReference}</td>
                        <td className="py-3 px-2">
                          <div className="font-medium text-[#111111] leading-snug">{item.designation}</div>
                          {(articleObj?.description || articleObj?.notes) && (
                            <div className="text-[11px] text-neutral-600 leading-snug mt-0.5">
                              {articleObj.description || articleObj.notes}
                            </div>
                          )}
                          {item.brand && <div className="text-[11.5px] text-neutral-500 mt-0.5">{item.brand}</div>}
                        </td>
                        <td className="py-3 px-2">
                          <span className="inline-flex items-center gap-1 font-mono text-[12px] font-medium text-neutral-700">
                            <MapPin className="w-3 h-3 text-amber-600 shrink-0" />
                            {location}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right font-mono font-semibold text-[13px] text-[#111111] tabular-nums whitespace-nowrap">
                          {item.quantity}{' '}
                          <span className="font-sans text-[11px] font-normal text-neutral-500">{item.unit}</span>
                        </td>
                        <td className="py-3 px-2 text-center">
                          <div className="w-4 h-4 border border-neutral-400 mx-auto" />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Total units count */}
          <div className="flex justify-between items-center py-3 border-y border-neutral-200 text-[13px]">
            <span className="text-neutral-600">
              Total pièces à charger :{' '}
              <strong className="font-mono text-[#111111] tabular-nums">
                {effective.totalActiveQty} unité(s)
              </strong>
              {effective.totalReturnedQty > 0 && (
                <span className="text-[11.5px] text-neutral-500 ml-1.5">
                  (hors {effective.totalReturnedQty} pièce(s) retournée(s))
                </span>
              )}
            </span>
            <span className="font-medium text-neutral-700">
              Contrôle qualité emballage : Conforme &amp; Scellé
            </span>
          </div>

          {/* Signatures & Décharge */}
          <div className="pt-6 grid grid-cols-2 gap-10 text-[12.5px]">
            <div className="space-y-12">
              <div>
                <span className="font-semibold text-[#111111] block">Décharge Réceptionnaire (Client / Chauffeur)</span>
                <span className="text-[11px] text-neutral-500">Nom, date, heure et signature</span>
              </div>
              <div className="border-b border-neutral-300 w-52" />
            </div>
            <div className={`${showStamp && companyInfo.stampUrl ? 'space-y-2' : 'space-y-12'} sm:text-right flex flex-col sm:items-end`}>
              <div>
                <span className="font-semibold text-[#111111] block">Visa Sortie Magasin {blCompanyLabel}</span>
                <span className="text-[11px] text-neutral-500">{sale.userName} · Magasinier</span>
              </div>
              {showStamp && companyInfo.stampUrl && (
                <img
                  src={companyInfo.stampUrl}
                  alt={`Cachet et signature ${blCompanyLabel}`}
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
