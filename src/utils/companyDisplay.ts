import {
  CompanyBrandDisplayZones,
  CompanyDisplayZone,
  CompanyInfo,
  CompanyNameDisplayMode,
  DEFAULT_COMPANY_BRAND_DISPLAY_ZONES,
} from '../types';

export interface CompanyDisplayZoneMeta {
  key: CompanyDisplayZone;
  label: string;
  description: string;
}

export const COMPANY_DISPLAY_ZONE_CONFIGS: CompanyDisplayZoneMeta[] = [
  {
    key: 'sidebar',
    label: 'Barre latérale (Menu)',
    description: 'Bandeau en haut du menu de navigation (ordinateur et mobile)',
  },
  {
    key: 'login',
    label: 'Écran de connexion',
    description: 'Titre affiché sur la page d’identification opérateur',
  },
  {
    key: 'dashboard',
    label: 'Tableau de bord & accueil',
    description: 'Bannière de bienvenue et message d’ouverture de session',
  },
  {
    key: 'invoicesAndReceipts',
    label: 'Factures, Reçus & Paiements',
    description: 'Factures A4, tickets 80 mm, reçus de règlement et tickets d’avoir',
  },
  {
    key: 'quotesAndOrders',
    label: 'Devis, BL & Bons de commande',
    description: 'Factures proforma, bons de livraison et commandes fournisseurs',
  },
  {
    key: 'reportsAndInventory',
    label: 'Rapports, Inventaires & Réappro',
    description: 'Bilans imprimés/CSV, feuilles d’inventaire et bons de transfert boutique',
  },
  {
    key: 'binLabels',
    label: 'Étiquettes casiers / rayons',
    description: 'En-tête des étiquettes d’emplacements imprimées',
  },
  {
    key: 'customerMessages',
    label: 'Relances clients (WhatsApp / SMS)',
    description: 'Nom utilisé dans les messages de suivi et fidélité clients',
  },
];

export function resolveCompanyBrandDisplayZones(
  zones?: Partial<CompanyBrandDisplayZones> | null
): CompanyBrandDisplayZones {
  const result: CompanyBrandDisplayZones = { ...DEFAULT_COMPANY_BRAND_DISPLAY_ZONES };
  if (!zones) return result;
  (Object.keys(DEFAULT_COMPANY_BRAND_DISPLAY_ZONES) as CompanyDisplayZone[]).forEach((key) => {
    const val = zones[key];
    if (val === 'name' || val === 'shortName') {
      result[key] = val;
    }
  });
  return result;
}

function sanitizeCompanyName(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.toUpperCase().includes('EQUIPSTOCK')) return '';
  return trimmed;
}

function sanitizeCompanyShortName(raw?: string): string {
  const trimmed = (raw || '').trim();
  const upper = trimmed.toUpperCase();
  if (!trimmed || upper === 'ESP' || upper === 'E-STOCK' || upper.includes('EQUIPSTOCK')) {
    return '';
  }
  return trimmed;
}

export function getCompanyDisplayName(
  companyInfo: Partial<CompanyInfo> | null | undefined,
  zone: CompanyDisplayZone,
  fallback: string = 'WKRLI'
): string {
  const zones = resolveCompanyBrandDisplayZones(companyInfo?.brandDisplayZones);
  const mode: CompanyNameDisplayMode = zones[zone];
  const cleanName = sanitizeCompanyName(companyInfo?.name);
  const cleanShortName = sanitizeCompanyShortName(companyInfo?.shortName);

  if (mode === 'shortName') {
    return cleanShortName || cleanName || fallback;
  }
  return cleanName || cleanShortName || fallback;
}
