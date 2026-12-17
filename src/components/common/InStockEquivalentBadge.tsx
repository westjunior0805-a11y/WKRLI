import React from 'react';
import { Link2 } from 'lucide-react';
import {
  InStockEquivalentItem,
  formatEquivalentCompactSummary,
  formatEquivalentDetailedTooltip,
} from '../../utils/equivalenceHelpers';

interface InStockEquivalentBadgeProps {
  equivalents: InStockEquivalentItem[];
  maxShown?: number;
  includeWarehouse?: boolean;
  className?: string;
}

/**
 * Compact, non-blocking inline indicator surfacing available equivalent stock
 * without wordy prose, with full per-warehouse breakdown on hover.
 */
export const InStockEquivalentBadge: React.FC<InStockEquivalentBadgeProps> = ({
  equivalents,
  maxShown = 2,
  includeWarehouse = false,
  className = '',
}) => {
  if (!equivalents || equivalents.length === 0) return null;

  const summary = formatEquivalentCompactSummary(equivalents, {
    maxShown,
    includeSingleWarehouse: includeWarehouse,
  });
  const tooltip = formatEquivalentDetailedTooltip(equivalents);

  return (
    <div
      title={tooltip}
      className={`inline-flex items-center gap-1 text-[10.5px] leading-tight text-teal-800 dark:text-teal-300 max-w-full ${className}`}
    >
      <Link2 className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
      <span className="font-semibold shrink-0">Équiv. stock :</span>
      <span className="font-mono tabular-nums font-bold truncate">{summary}</span>
    </div>
  );
};
