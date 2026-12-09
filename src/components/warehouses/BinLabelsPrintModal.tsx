import React, { useMemo, useState } from 'react';
import { Article, Warehouse, WarehouseStock } from '../../types';
import {
  cleanBrandName,
  formatSlotDisplayLabel,
  getEffectiveArticleBrandOffers,
  getWarehouseBrandLocationSlots,
} from '../../utils/articleHelpers';
import { downloadElementAsPdf, printElementById } from '../../utils/pdfExporter';
import { FileDown, MapPin, Printer, Tag, X } from 'lucide-react';

interface BinLabelsPrintModalProps {
  isOpen: boolean;
  articles: Article[];
  stocks: WarehouseStock[];
  warehouses: Warehouse[];
  warehouseId?: string;
  companyName?: string;
  onClose: () => void;
}

interface PrintableBinLabel {
  key: string;
  mainReference: string;
  designation: string;
  brand: string;
  packaging: string;
  location: string;
  displayLocation: string;
  warehouseName: string;
  warehouseCode: string;
  quantity: number;
  unit: string;
  equivalentRef: string;
}

export const BinLabelsPrintModal: React.FC<BinLabelsPrintModalProps> = ({
  isOpen,
  articles,
  stocks,
  warehouses,
  warehouseId,
  companyName = 'EquipStock Pro',
  onClose,
}) => {
  const [columns, setColumns] = useState<2 | 3>(3);
  const [onlyPositiveStock, setOnlyPositiveStock] = useState<boolean>(false);
  const [showQuantity, setShowQuantity] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const labels = useMemo<PrintableBinLabel[]>(() => {
    if (!isOpen) return [];
    const targetWarehouses = warehouseId
      ? warehouses.filter((w) => w.id === warehouseId)
      : warehouses;
    const out: PrintableBinLabel[] = [];

    for (const art of articles) {
      const artStocks = stocks.filter((s) => s.articleId === art.id);
      const offers = getEffectiveArticleBrandOffers(art, artStocks);
      const distinctBrands = Array.from(
        new Map(
          offers.map((o) => {
            const cb = cleanBrandName(o.brand);
            return [cb.toLowerCase(), cb] as const;
          })
        ).values()
      );

      for (const wh of targetWarehouses) {
        const stWh = artStocks.find((s) => s.warehouseId === wh.id);
        for (const brand of distinctBrands) {
          const slots = getWarehouseBrandLocationSlots(
            stWh,
            art,
            brand,
            wh.id,
            warehouses,
            artStocks
          );
          for (const slot of slots) {
            if (onlyPositiveStock && slot.quantity <= 0) continue;
            const displayLoc = formatSlotDisplayLabel(slot);
            if (!warehouseId && slot.quantity <= 0 && displayLoc === 'Non renseigné') continue;
            out.push({
              key: `${art.id}-${wh.id}-${brand}-${slot.id}`,
              mainReference: art.mainReference,
              designation: art.designation,
              brand: brand || 'Sans marque',
              packaging: slot.packaging || '',
              location: slot.location || 'Non renseigné',
              displayLocation: displayLoc,
              warehouseName: wh.name,
              warehouseCode: wh.code,
              quantity: slot.quantity,
              unit: art.unit || 'Pièce',
              equivalentRef: art.equivalentReferences?.[0] || '',
            });
          }
        }
      }
    }

    // Fallback if all slots were filtered out when printing empty-stock catalog articles
    if (out.length === 0 && !onlyPositiveStock) {
      const defaultWh =
        (warehouseId ? warehouses.find((w) => w.id === warehouseId) : warehouses[0]) || null;
      for (const art of articles) {
        out.push({
          key: `${art.id}-fallback`,
          mainReference: art.mainReference,
          designation: art.designation,
          brand: cleanBrandName(art.brand) || 'Sans marque',
          packaging: '',
          location: art.defaultLocation || 'Non renseigné',
          displayLocation: art.defaultLocation || 'Non renseigné',
          warehouseName: defaultWh?.name || 'Magasin',
          warehouseCode: defaultWh?.code || 'MAG',
          quantity: 0,
          unit: art.unit || 'Pièce',
          equivalentRef: art.equivalentReferences?.[0] || '',
        });
      }
    }

    return out.sort((a, b) =>
      a.displayLocation.localeCompare(b.displayLocation, 'fr', { numeric: true })
    );
  }, [isOpen, articles, stocks, warehouses, warehouseId, onlyPositiveStock]);

  if (!isOpen) return null;

  const handleDownloadPdf = async () => {
    setIsExportingPdf(true);
    try {
      await downloadElementAsPdf(
        'printable-bin-labels-sheet',
        `etiquettes_rayon_${new Date().toISOString().slice(0, 10)}.pdf`,
        'A4'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#1E1E1E] border border-[#111111] dark:border-[#444444] shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 bg-[#111111] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Tag className="w-4 h-4 text-[#FFCD11]" />
            <div>
              <h3 className="text-sm font-bold leading-tight">
                Étiquettes de casier &amp; rayon ({labels.length})
              </h3>
              <p className="text-[11px] text-slate-300">
                1 étiquette générée par emplacement / conditionnement (Sachet, Paquet…)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center border border-slate-600 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setColumns(3)}
                className={`px-2.5 py-1 cursor-pointer transition-colors ${
                  columns === 3 ? 'bg-[#FFCD11] text-[#111111]' : 'text-slate-300 hover:text-white'
                }`}
              >
                3 col. (Compact)
              </button>
              <button
                type="button"
                onClick={() => setColumns(2)}
                className={`px-2.5 py-1 cursor-pointer transition-colors ${
                  columns === 2 ? 'bg-[#FFCD11] text-[#111111]' : 'text-slate-300 hover:text-white'
                }`}
              >
                2 col. (Grand)
              </button>
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none px-2">
              <input
                type="checkbox"
                checked={onlyPositiveStock}
                onChange={(e) => setOnlyPositiveStock(e.target.checked)}
                className="accent-[#FFCD11]"
              />
              <span>Stock &gt; 0</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none px-2">
              <input
                type="checkbox"
                checked={showQuantity}
                onChange={(e) => setShowQuantity(e.target.checked)}
                className="accent-[#FFCD11]"
              />
              <span>Afficher qté</span>
            </label>

            <button
              type="button"
              disabled={isExportingPdf || labels.length === 0}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/20 cursor-pointer disabled:opacity-40"
            >
              <FileDown className="w-3.5 h-3.5" />
              {isExportingPdf ? 'Export...' : 'PDF'}
            </button>

            <button
              type="button"
              disabled={labels.length === 0}
              onClick={() => printElementById('printable-bin-labels-sheet', 'A4')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] cursor-pointer disabled:opacity-40"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer A4
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 preview */}
        <div className="flex-1 overflow-y-auto bg-[#F0F0F0] p-4 sm:p-6">
          {labels.length === 0 ? (
            <div className="bg-white border border-neutral-300 p-10 text-center text-sm text-neutral-500 max-w-lg mx-auto">
              Aucune étiquette à imprimer avec les critères actuels. Décochez « Stock &gt; 0 » si
              vous souhaitez imprimer des étiquettes pour des pièces à stock nul.
            </div>
          ) : (
            <div
              id="printable-bin-labels-sheet"
              className="bg-white text-black mx-auto max-w-[820px] p-5 shadow-sm border border-neutral-300"
            >
              <div className="flex items-center justify-between border-b border-black pb-2 mb-3 text-[11px]">
                <span className="font-extrabold uppercase tracking-tight">{companyName}</span>
                <span className="font-mono text-neutral-600">
                  Planche d&apos;étiquettes casier · {labels.length} étiquette
                  {labels.length > 1 ? 's' : ''}
                </span>
              </div>

              <div
                className={`grid gap-2.5 ${
                  columns === 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {labels.map((lbl) => (
                  <div
                    key={lbl.key}
                    className="border-2 border-dashed border-neutral-500 p-2.5 flex flex-col justify-between bg-white break-inside-avoid min-h-[118px]"
                  >
                    {/* Top row: Location + Packaging banner */}
                    <div className="flex items-center justify-between gap-1.5 border-b border-neutral-300 pb-1.5">
                      <div className="inline-flex items-center gap-1 min-w-0">
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-black" />
                        <span className="font-mono text-xs font-extrabold uppercase truncate">
                          {lbl.location}
                        </span>
                      </div>
                      {lbl.packaging ? (
                        <span className="px-1.5 py-0.5 text-[10px] font-extrabold uppercase bg-black text-white shrink-0">
                          {lbl.packaging}
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] font-bold text-neutral-500 shrink-0">
                          {lbl.warehouseCode}
                        </span>
                      )}
                    </div>

                    {/* Center: Reference & Designation */}
                    <div className="my-1.5">
                      <div
                        className={`font-mono font-black tracking-tight leading-tight text-black ${
                          columns === 2 ? 'text-lg' : 'text-base'
                        }`}
                      >
                        {lbl.mainReference}
                      </div>
                      <div className="text-[11px] font-semibold text-neutral-800 line-clamp-2 leading-snug mt-0.5">
                        {lbl.designation}
                      </div>
                    </div>

                    {/* Bottom metadata */}
                    <div className="pt-1 border-t border-neutral-200 flex items-center justify-between gap-2 text-[10px] text-neutral-700">
                      <span className="font-bold uppercase truncate">
                        {lbl.brand}
                        {lbl.equivalentRef ? ` · Éq: ${lbl.equivalentRef}` : ''}
                      </span>
                      <span className="font-mono shrink-0 text-neutral-600">
                        {showQuantity ? `${lbl.quantity} ${lbl.unit}` : lbl.warehouseCode}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
