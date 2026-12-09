import React, { useEffect, useState } from 'react';
import { Article, Warehouse } from '../../types';
import { MapPin, X } from 'lucide-react';

interface BulkLocationModalProps {
  isOpen: boolean;
  selectedArticles: Article[];
  warehouses: Warehouse[];
  defaultWarehouseId?: string;
  onClose: () => void;
  onApply: (warehouseId: string, newLocation: string) => void;
}

export const BulkLocationModal: React.FC<BulkLocationModalProps> = ({
  isOpen,
  selectedArticles,
  warehouses,
  defaultWarehouseId,
  onClose,
  onApply,
}) => {
  const [warehouseId, setWarehouseId] = useState<string>(
    defaultWarehouseId || warehouses[0]?.id || ''
  );
  const [location, setLocation] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setWarehouseId(defaultWarehouseId || warehouses[0]?.id || '');
      setLocation('');
    }
  }, [isOpen, defaultWarehouseId, warehouses]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!warehouseId || !location.trim()) return;
    onApply(warehouseId, location.trim());
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#1E1E1E] border border-[#111111] dark:border-[#444444] shadow-2xl max-w-md w-full overflow-hidden">
        <div className="px-5 py-3.5 bg-[#111111] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#FFCD11]" />
            <h3 className="text-sm font-bold">
              Affecter un emplacement ({selectedArticles.length} pièce
              {selectedArticles.length > 1 ? 's' : ''})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-300 hover:text-white cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            L&apos;emplacement saisi sera appliqué dans le dépôt choisi aux{' '}
            <strong className="font-mono text-slate-900 dark:text-white">
              {selectedArticles.length}
            </strong>{' '}
            référence{selectedArticles.length > 1 ? 's' : ''} sélectionnée
            {selectedArticles.length > 1 ? 's' : ''}.
          </p>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Dépôt concerné *
            </label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              required
              className="w-full px-3 py-2 text-xs font-semibold bg-white dark:bg-[#262626] text-slate-900 dark:text-white border border-slate-300 dark:border-slate-600 focus:outline-none focus:border-[#111111]"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Nouvel emplacement / Rayon *
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Ex: Allée B · R2-04, Zone Paquets..."
              required
              autoFocus
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#262626] text-slate-900 dark:text-white border border-slate-300 dark:border-slate-600 focus:outline-none focus:border-[#111111]"
            />
          </div>

          <div className="max-h-28 overflow-y-auto border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#252525] p-2.5 space-y-1 text-[11px]">
            {selectedArticles.slice(0, 12).map((art) => (
              <div
                key={art.id}
                className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-300"
              >
                <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                  {art.mainReference}
                </span>
                <span className="truncate">{art.designation}</span>
              </div>
            ))}
            {selectedArticles.length > 12 && (
              <div className="text-slate-500 italic pt-1">
                + {selectedArticles.length - 12} autre(s) référence(s)…
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={!location.trim() || !warehouseId}
              className="px-4 py-2 text-xs font-bold bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] border border-[#111111] disabled:opacity-40 cursor-pointer"
            >
              Appliquer l&apos;emplacement
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
