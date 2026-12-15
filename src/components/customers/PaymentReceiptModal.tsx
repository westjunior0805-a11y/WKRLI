import React from 'react';
import { Customer, PaymentRecord, Warehouse } from '../../types';
import { formatFCFA, formatDateTime } from '../../utils/formatters';
import { getCustomerCreditSummary } from '../../utils/customerAccount';
import { printElementById, downloadElementAsPdf } from '../../utils/pdfExporter';
import { Printer, X, CheckCircle2, Download } from 'lucide-react';
import { useStock } from '../../context/StockContext';
import { getCompanyDisplayName } from '../../utils/companyDisplay';

interface PaymentReceiptModalProps {
  payment: PaymentRecord | null;
  customer: Customer | null;
  onClose: () => void;
}

export const PaymentReceiptModal: React.FC<PaymentReceiptModalProps> = ({
  payment,
  customer,
  onClose,
}) => {
  const { getWarehouseById, companyInfo, sales, payments } = useStock();

  const [isDownloadingPdf, setIsDownloadingPdf] = React.useState(false);
  const [showStamp, setShowStamp] = React.useState(true);

  if (!payment) return null;

  const receiptCompanyLabel = getCompanyDisplayName(companyInfo, 'invoicesAndReceipts', 'WKRLI');
  const warehouse: Warehouse | undefined = getWarehouseById(payment.warehouseId);
  const isAcompte = payment.paymentType === 'ACOMPTE_CLIENT';

  const handlePrint = () => {
    printElementById('printable-payment-receipt', 'A4');
  };

  const handleDownloadPdf = async () => {
    setIsDownloadingPdf(true);
    try {
      const prefix = isAcompte ? 'Recu_Acompte' : 'Recu_Reglement';
      await downloadElementAsPdf('printable-payment-receipt', `${prefix}_${payment.reference || payment.id}`, 'A4');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden my-4 flex flex-col max-h-[90vh]">
        {/* Modal Controls (Hidden when printing) */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0 print:hidden">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">
              {isAcompte ? 'Reçu d’Acompte Client' : 'Reçu de Règlement Client'}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            {companyInfo.stampUrl && (
              <button
                type="button"
                onClick={() => setShowStamp((v) => !v)}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1 border cursor-pointer ${
                  showStamp
                    ? 'bg-sky-500/20 text-sky-200 border-sky-400/40 hover:bg-sky-500/30'
                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                }`}
                title="Afficher ou masquer le cachet et la signature sur ce reçu"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{showStamp ? 'Cachet' : 'Sans cachet'}</span>
              </button>
            )}
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer
            </button>
            <button
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              title="Télécharger directement le fichier PDF"
            >
              <Download className="w-3.5 h-3.5" />
              {isDownloadingPdf ? 'Génération...' : 'Télécharger PDF'}
            </button>
            <button
              onClick={onClose}
              className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Voucher Paper */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/50 flex justify-center">
          <div
            id="printable-payment-receipt"
            className="bg-white text-slate-900 shadow-sm border border-slate-200 p-6 sm:p-8 w-full text-xs font-sans space-y-4 rounded-lg"
          >
            {/* Header / Brand */}
            <div className="text-center border-b border-slate-200 pb-4">
              {companyInfo.logoUrl && (
                <img
                  src={companyInfo.logoUrl}
                  alt={receiptCompanyLabel}
                  className="w-12 h-12 object-contain mx-auto mb-1.5"
                />
              )}
              <h2 className="text-lg font-black tracking-wider text-slate-900 uppercase">
                {receiptCompanyLabel}
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                {companyInfo.slogan}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {warehouse?.name || 'Magasin Central'} • {companyInfo.address} • Tél : {companyInfo.phone}
              </p>
              <div className="inline-block mt-2 px-3 py-1 bg-slate-100 rounded text-slate-800 font-mono font-bold text-xs uppercase tracking-wider">
                {isAcompte ? "BON D'ENCAISSEMENT D'ACOMPTE" : 'QUITTANCE DE RÈGLEMENT DE CRÉANCE'}
              </div>
            </div>

            {/* Receipt Meta */}
            <div className="grid grid-cols-2 gap-3 text-[11px] bg-slate-50 p-3 rounded border border-slate-200/80">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">N° Reçu / Pièce</span>
                <span className="font-mono font-bold text-slate-900">{payment.id}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 block text-[10px] uppercase">Date & Heure</span>
                <span className="font-mono text-slate-800">{formatDateTime(payment.date)}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Client Bénéficiaire</span>
                <span className="font-bold text-slate-900">{customer?.name || payment.customerName || 'Client'}</span>
                {customer?.code && (
                  <span className="block font-mono text-[10px] text-slate-500">Code : {customer.code}</span>
                )}
              </div>
              <div className="text-right">
                <span className="text-slate-400 block text-[10px] uppercase">Mode de Paiement</span>
                <span className="font-semibold text-slate-800 uppercase">
                  {payment.method === 'DIRECTION'
                    ? 'Direction / Boss (Hors caisse)'
                    : payment.method.replace('_', ' ')}
                </span>
                {payment.reference && (
                  <span className="block font-mono text-[10px] text-slate-500">Réf : {payment.reference}</span>
                )}
              </div>
            </div>

            {/* Amount Box */}
            <div className="p-4 bg-emerald-50 rounded-lg border border-emerald-200 text-center space-y-1">
              <span className="text-xs font-semibold text-emerald-800 uppercase tracking-wider">
                Montant Reçu & Encaissé
              </span>
              <div className="text-2xl sm:text-3xl font-black font-mono text-emerald-900">
                {formatFCFA(payment.amount)}
              </div>
              <p className="text-[11px] text-emerald-700 italic">
                {payment.notes || (isAcompte ? 'Acompte / avance sur commande' : 'Règlement de facture/créance')}
              </p>
            </div>

            {/* Account Situation */}
            {customer && (() => {
              const summary = getCustomerCreditSummary(customer, sales, payments);
              return (
                <div className="p-3 bg-slate-50 rounded border border-slate-200 text-[11px] space-y-1.5">
                  <div className="font-semibold text-slate-700 uppercase text-[10px] tracking-wider mb-1 border-b border-slate-200 pb-1">
                    Situation du compte client à ce jour
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Somme des achats (à crédit) :</span>
                    <span className="font-mono font-bold text-slate-900">
                      {formatFCFA(summary.totalPurchases)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Somme des acomptes versés :</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {formatFCFA(summary.totalAcomptes)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-slate-200">
                    <span className="font-bold text-slate-800">Montant de la créance (Achats − Acomptes) :</span>
                    <span className={`font-mono font-bold ${summary.creance > 0 ? 'text-rose-700' : 'text-slate-800'}`}>
                      {formatFCFA(summary.creance)}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Signatures & Stamp */}
            <div className="pt-6 border-t border-slate-200 grid grid-cols-2 gap-4 text-center text-[10px] text-slate-500">
              <div className="border border-dashed border-slate-300 rounded p-3 min-h-[116px] flex flex-col justify-between">
                <span>Signature du Client</span>
                <span className="text-[9px] text-slate-400 italic">Pour accord et accusé de versement</span>
              </div>
              <div className="border border-dashed border-slate-300 rounded p-3 min-h-[116px] flex flex-col justify-between items-center">
                <span>Cachet &amp; Opérateur Caissier</span>
                {showStamp && companyInfo.stampUrl && (
                  <img
                    src={companyInfo.stampUrl}
                    alt={`Cachet et signature ${receiptCompanyLabel}`}
                    className="h-16 w-auto object-contain mix-blend-multiply select-none pointer-events-none my-0.5"
                  />
                )}
                <span className="font-semibold text-slate-800">{payment.userName}</span>
              </div>
            </div>

            <div className="text-center text-[9px] text-slate-400 pt-2">
              Document officiel à conserver précieusement • Émis par {receiptCompanyLabel}
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 print:hidden">
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
          >
            Fermer
          </button>
          <button
            onClick={handlePrint}
            className="px-4 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg inline-flex items-center gap-1.5 shadow-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimer le reçu
          </button>
        </div>
      </div>
    </div>
  );
};
