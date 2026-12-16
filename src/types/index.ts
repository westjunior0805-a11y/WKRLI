export type UserRole = 'ADMIN' | 'RESPONSABLE' | 'MAGASINIER';

export interface UserPermissions {
  canSell: boolean;                 // Accès au Guichet / Nouvelle Vente
  canOverridePrice: boolean;        // Modifier les prix de vente et accorder des remises exceptionnelles
  canBackdateTransactions: boolean; // Antidater une vente ou un mouvement de caisse sans code PIN externe
  canDeleteSales: boolean;          // Annuler, rembourser ou supprimer une vente enregistrée
  canManageCash: boolean;           // Ouvrir/clôturer la caisse, enregistrer dépenses et versements banque
  canManageQuotes: boolean;         // Créer et convertir des devis / factures proforma
  canManageCustomers: boolean;      // Créer, modifier les clients et ajuster leurs soldes / créances
  canManageCatalog: boolean;        // Créer, modifier ou importer des articles au catalogue
  canDeleteArticles: boolean;       // Supprimer des fiches articles du catalogue
  canViewPurchasePrices: boolean;   // Voir les prix d'achat fournisseurs et les marges bénéficiaires
  canManageStockMovements: boolean; // Enregistrer des entrées, sorties, transferts et ajustements rapides de stock
  canManageInventory: boolean;      // Créer et valider des sessions d'inventaire physique
  canManagePurchases: boolean;      // Créer et réceptionner des commandes fournisseurs
  canManageWarehouses: boolean;     // Créer, modifier ou supprimer des magasins/dépôts
  canViewReports: boolean;          // Consulter les bilans financiers et rapports de ventes
  canManageUsers: boolean;          // Gérer les utilisateurs, les rôles, les autorisations et l'entreprise
  canManageDatabase: boolean;       // Exporter, restaurer ou purger la base de données (Table rase)
}

export type CompanyNameDisplayMode = 'name' | 'shortName';

export type CompanyDisplayZone =
  | 'sidebar'
  | 'login'
  | 'dashboard'
  | 'invoicesAndReceipts'
  | 'quotesAndOrders'
  | 'reportsAndInventory'
  | 'binLabels'
  | 'customerMessages';

export type CompanyBrandDisplayZones = Record<CompanyDisplayZone, CompanyNameDisplayMode>;

export const DEFAULT_COMPANY_BRAND_DISPLAY_ZONES: CompanyBrandDisplayZones = {
  sidebar: 'shortName',
  login: 'name',
  dashboard: 'shortName',
  invoicesAndReceipts: 'name',
  quotesAndOrders: 'name',
  reportsAndInventory: 'name',
  binLabels: 'shortName',
  customerMessages: 'name',
};

export interface CompanyInfo {
  name: string;          // Raison sociale complète (ex: EQUIPSTOCK PRO S.A.R.L)
  shortName: string;     // Sigle / Initiales (ex: ESP)
  slogan: string;        // Activité / Slogan commercial
  address: string;       // Adresse géographique complète
  phone: string;         // Numéros de téléphone
  email: string;         // Adresse email de contact / commercial
  website?: string;      // Site web optionnel
  ninea: string;         // Numéro NINEA
  rc: string;            // Numéro Registre du Commerce (RC)
  capital?: string;      // Capital social (ex: 10 000 000 FCFA)
  bankInfo: string;      // Coordonnées bancaires / Wave / Orange Money sur factures
  invoiceFooter: string; // Mentions légales et conditions au bas des factures et reçus
  logoUrl?: string;      // Logo optionnel (dataURI ou URL)
  stampUrl?: string;     // Cachet et signature de l'entreprise (dataURI ou chemin local)
  currency: string;      // Devise par défaut (ex: FCFA)
  brandDisplayZones?: Partial<CompanyBrandDisplayZones>; // Choix Nom complet vs Sigle par zone
  loyaltyPolicy?: LoyaltyPolicyConfig; // Politique clientèle, paliers, remises, RFA & relances
  isStockFrozen?: boolean;             // État partagé en temps réel du mode Gel de stock
  boutiqueWarehouseId?: string;        // Magasin Boutique par défaut partagé en temps réel
  updatedAt?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  role: UserRole;
  email: string;
  pinCode?: string; // Code PIN à 4 chiffres pour l'ouverture de session opérateur sécurisée
  assignedWarehouseId?: string; // For MAGASINIER
  isActive?: boolean;
  phone?: string;
  avatarUrl?: string;
  firebaseUid?: string;
  permissions?: Partial<UserPermissions>; // Autorisations personnalisées par utilisateur
  createdAt?: string;
  lastLoginAt?: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  location: string;
  phone: string;
  manager: string;
  isActive: boolean;
  isDefault: boolean;
  notes?: string;
}

export type ArticleCategory =
  // Pièces transversales / Multi-systèmes
  | 'Étanchéité & Joints'
  | 'Axes, Bagues & Articulations'
  | 'Roulements, Paliers & Courroies'
  | 'Visserie, Boulonnerie & Fixations'
  | 'Flexibles, Raccords & Durites'
  | 'Lubrifiants, Fluides & Consommables'
  | 'Cabine, Carrosserie & Divers'
  // Systèmes Machine
  | 'Filtration'
  | 'Moteur & Refroidissement'
  | 'Système Injection & Carburant'
  | 'Hydraulique & Vérins'
  | 'Transmission & Ponts'
  | 'Train de Roulement & Chenilles'
  | 'Freinage & Friction'
  | 'Électricité & Démarreurs'
  | 'Outils d’Attaque au Sol (Dents/Lames)';

export const ARTICLE_CATEGORY_GROUPS: Array<{
  label: string;
  categories: ArticleCategory[];
}> = [
  {
    label: 'Pièces transversales / Multi-systèmes',
    categories: [
      'Étanchéité & Joints',
      'Axes, Bagues & Articulations',
      'Roulements, Paliers & Courroies',
      'Visserie, Boulonnerie & Fixations',
      'Flexibles, Raccords & Durites',
      'Lubrifiants, Fluides & Consommables',
      'Cabine, Carrosserie & Divers',
    ],
  },
  {
    label: 'Systèmes Machine',
    categories: [
      'Filtration',
      'Moteur & Refroidissement',
      'Système Injection & Carburant',
      'Hydraulique & Vérins',
      'Transmission & Ponts',
      'Train de Roulement & Chenilles',
      'Freinage & Friction',
      'Électricité & Démarreurs',
      'Outils d’Attaque au Sol (Dents/Lames)',
    ],
  },
];

export const ALL_ARTICLE_CATEGORIES: ArticleCategory[] =
  ARTICLE_CATEGORY_GROUPS.flatMap((g) => g.categories);

export interface ArticleBrandOffer {
  id: string; // Identifiant de l'offre ou nom de marque
  brand: string; // Ex: Caterpillar, CTP, ITR, Donaldson, Fleetguard, Komatsu, Bosch, etc.
  brandReference?: string; // Référence spécifique de ce fabricant si différente de la référence pivot
  purchasePrice: number; // En FCFA
  salePrice: number; // En FCFA
  stockQuantity?: number; // Quantité disponible spécifique à cette marque
  location?: string; // Emplacement(s) associé(s) à cette marque
  locations?: string[]; // Liste des emplacements distincts pour cette marque
  invoiceNumber?: string; // Numéro(s) de facture de commande associé(s)
  invoiceNumbers?: string[]; // Liste des numéros de facture de commande
  preferredSupplier?: string;
  barcode?: string;
  isDefault?: boolean;
  notes?: string;
}

export interface MachineApplication {
  id: string;
  productFamily?: string; // Famille de produits (ex: "EXCAVATOR", "TRACK-TYPE TRACTOR", "WHEEL LOADER")
  subFamily?: string; // Sous-famille (ex: "320", "MEDIUM EXCAVATOR", "TRACK TYPE TRACTOR")
  model: string; // Modèle de vente (ex: "320D", "320D L", "966H", "D6R")
  serialPrefix?: string; // Préfixe (ex: "FAL", "WBN", "B4L")
  system?: string; // Optionnel : Système / Ensemble
  quantityRequired?: number; // Optionnel : Quantité requise par machine
  notes?: string; // Optionnel : Remarques
  createdAt?: string;
}

export interface Article {
  id: string;
  mainReference: string; // Référence constructeur / pivot principale (unique au catalogue)
  designation: string; // Nom de la pièce
  description?: string; // Description détaillée de la pièce
  brand: string; // Marque principale / de référence (ex: Caterpillar ou Générique)
  category: ArticleCategory;
  compatibleMachines: string[]; // Ex: ["CAT 336D", "CAT 330D"]
  machineApplications?: MachineApplication[]; // Where Used (Modèle d'affectation Caterpillar SIS 2.0)
  equivalentReferences: string[]; // Ex: ["Donaldson P551313", "Baldwin B7299", "LF3349"]
  purchasePrice: number; // En FCFA (prix de la marque principale)
  salePrice: number; // En FCFA (prix de la marque principale)
  minStockThreshold: number; // Seuil de réapprovisionnement minimal (global pour la pièce)
  warehouseMinThresholds?: Record<string, number>; // Norme de stock minimum spécifique par dépôt/boutique (warehouseId -> quantité min)
  brandOffers?: ArticleBrandOffer[]; // Grille multi-marques & constructeurs avec leurs prix et stocks respectifs
  defaultLocation: string; // Emplacement théorique (ex: Travée A - Étagère 03)
  invoiceNumber?: string; // Numéro de facture de commande de référence
  rack?: string; // Rayonnage (ex: Rayonnage B)
  shelf?: string; // Étagère (ex: Étagère 03)
  bin?: string; // Case (ex: Case 12)
  warehouseLocation?: string; // Nom du magasin de référence pour l'emplacement
  preferredSupplier?: string; // Fournisseur habituel
  imageUrl?: string; // URL ou dataURI de l'image
  imageType?: 'REAL_PHOTO' | 'SUPPLIER_IMAGE' | 'AI_ILLUSTRATION'; // Origine de l'image
  unit: string; // Unité, Jeu, Paire, Kit, Fût 200L, Mètre
  barcode?: string;
  weightKg?: number;
  status: 'active' | 'archived';
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockLocationSlot {
  id: string; // Identifiant stable du lot d'emplacement
  brand: string; // Marque associée ("" si Sans marque)
  packaging?: string; // Conditionnement optionnel (ex: Sachet, Paquet, Boîte, Vrac)
  location: string; // Emplacement physique dans ce magasin (ex: R1-A2, Zone Paquets B3)
  quantity: number; // Quantité physique disponible dans ce lot (>= 0)
  invoiceNumber?: string; // N° facture de commande optionnel associé à ce lot
  updatedAt?: string;
}

export const PACKAGING_SUGGESTIONS: string[] = [
  'Sachet',
  'Paquet',
  'Boîte',
  'Carton',
  'Vrac',
  'Unité',
];

export const OTHER_MOVEMENT_REASON_VALUE = '__OTHER__';

export const STOCK_IN_REASONS: string[] = [
  'Réception commande fournisseur',
  'Achat local / dépannage urgent',
  'Retour client (échange ou pièce non montée)',
  'Retour de prêt / essai client',
  'Remplacement sous garantie fournisseur',
  'Régularisation d’inventaire (excédent)',
  'Récupération / démontage',
];

export const STOCK_OUT_REASONS: string[] = [
  'Livraison / sortie client (hors caisse)',
  'Prêt / essai client',
  'Échange / remplacement SAV (garantie)',
  'Usage interne / dotation atelier',
  'Retour fournisseur (défectueux ou erreur de livraison)',
  'Casse, avarie ou pièce périmée',
  'Régularisation d’inventaire (manquant)',
  'Échantillon / geste commercial',
];

export interface WarehouseStock {
  articleId: string;
  warehouseId: string;
  quantity: number; // Quantité physique totale courante dans ce magasin
  brandBreakdown?: Record<string, number>; // Détail physique par marque (ex: { "Caterpillar": 2, "CTP": 8 })
  brandLocations?: Record<string, string>; // Emplacement(s) par marque dans ce magasin
  brandInvoices?: Record<string, string>; // Numéro(s) de facture de commande par marque
  locationSlots?: StockLocationSlot[]; // Ventilation multi-emplacements / conditionnements dans ce magasin
  shelfLocation?: string; // Emplacement spécifique dans ce magasin
  invoiceNumber?: string; // Numéro de facture de commande associé
  lastInventoryDate?: string;
  updatedAt?: string;
}

export type MovementType = 'ENTREE' | 'SORTIE' | 'TRANSFERT' | 'AJUSTEMENT';

export interface StockMovement {
  id: string;
  date: string; // ISO string
  type: MovementType;
  articleId: string;
  quantity: number; // Toujours positif; l'effet dépend du type
  sourceWarehouseId?: string; // Obligatoire si SORTIE ou TRANSFERT
  targetWarehouseId?: string; // Obligatoire si ENTREE ou TRANSFERT
  userId: string;
  userName: string;
  documentRef: string; // N° Bon de livraison, Facture, Bon de sortie, Ordre de transfert, PV inventaire
  reason: string; // Motif d'opération
  thirdParty?: string; // Fournisseur ou Client / Bénéficiaire
  unitPrice?: number; // Prix unitaire FCFA appliqué
  totalPrice?: number; // Total FCFA
  stockBefore?: number; // Stock avant opération (magasin concerné)
  stockAfter?: number; // Stock après opération (magasin concerné)
  stockScope?: 'WAREHOUSE' | 'GLOBAL'; // Périmètre du solde stockBefore/stockAfter (par défaut WAREHOUSE)
  brand?: string; // Marque concernée par le mouvement
  packaging?: string; // Conditionnement concerné (Sachet, Paquet...)
  locationLabel?: string; // Libellé lisible de l'emplacement / conditionnement
  sourceLocationSlotId?: string; // Lot d'emplacement source (SORTIE / TRANSFERT)
  targetLocationSlotId?: string; // Lot d'emplacement destination (ENTREE / TRANSFERT)
  notes?: string;
}

export type InventoryStatus = 'DRAFT' | 'COUNTING' | 'VALIDATED' | 'CANCELLED';

export type InventoryScope = 'FULL' | 'BY_LOCATION' | 'BY_BRAND' | 'BY_CATEGORY';

export interface CreateInventoryOptions {
  scope?: InventoryScope;
  targetLocations?: string[];
  targetBrands?: string[];
  targetCategories?: ArticleCategory[];
  onlyPositiveStock?: boolean;
}

export interface InventoryItemCount {
  articleId: string;
  brand?: string; // Marque spécifique de la pièce (ex: Caterpillar, Donaldson, CTP)
  brandReference?: string; // Référence propre à cette marque
  location?: string; // Emplacement de cette marque dans le magasin
  locationSlotId?: string; // Identifiant du lot d'emplacement (multi-emplacements)
  packaging?: string; // Conditionnement (ex: Sachet, Paquet)
  theoreticalQty: number; // Stock théorique gelé pour cette marque / cet emplacement
  countedQty: number | null; // Saisie du magasinier (null = non compté)
  variance: number; // countedQty - theoreticalQty
  unitCost: number; // Prix achat FCFA de cette marque
  salePrice?: number; // Prix de vente FCFA de cette marque
  varianceValue: number; // variance * unitCost
  notes?: string;
  countedAt?: string;
  countedBy?: string;
}

export interface InventorySession {
  id: string;
  warehouseId: string;
  code: string; // Ex: INV-DKR-2026-01
  date: string;
  status: InventoryStatus;
  supervisor: string;
  scope?: InventoryScope;
  scopeSummary?: string;
  scopeOptions?: CreateInventoryOptions;
  items: InventoryItemCount[];
  createdAt: string;
  updatedAt?: string;
  validatedAt?: string;
  validatedBy?: string;
  notes?: string;
}

export interface StockAlert {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  category: ArticleCategory;
  currentStock: number;
  minThreshold: number;
  deficit: number;
  alertType: 'RUPTURE' | 'SOUS_SEUIL';
  warehousesWithStock: { warehouseName: string; qty: number }[];
}

// ====================================================================
// MODULES VENTES, CLIENTS & CAISSE
// ====================================================================

export type PaymentMethod =
  | 'ESPECES'
  | 'WAVE'
  | 'ORANGE_MONEY'
  | 'VIREMENT'
  | 'CARTE'
  | 'DIRECTION'
  | 'CREDIT';

export interface CustomerDebtAdjustment {
  id: string;
  date: string; // ISO date
  amount: number; // + pour augmentation de créance (ex: solde antérieur), - pour diminution / remise sur créance
  previousDebt?: number;
  newDebt?: number;
  reason: string;
  userId?: string;
  userName?: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string; // Nom ou raison sociale
  phone?: string;
  address?: string;
  email?: string;
  outstandingBalance: number; // Solde restant dû (créances clients)
  depositBalance?: number; // Acomptes reçus / avances en compte / crédits disponibles
  debtAdjustments?: CustomerDebtAdjustment[]; // Historique des ajustements manuels de créances (solde initial, remises, régularisations)
  creditLimit?: number; // Plafond crédit
  manualTier?: LoyaltyTierId | 'AUTO'; // 'AUTO' (selon politique) ou forçage manuel d'un palier
  customDiscountPercent?: number; // Remise négociée spécifique (%) remplaçant le palier si définie
  paymentTermsDays?: number; // Délai de règlement autorisé (jours: 0 comptant, 15, 30)
  machines?: CustomerMachine[]; // Parc d'engins / machines enregistrées pour ce client
  lastFollowUpAt?: string; // Date ISO de la dernière relance commerciale / entretien
  lastFollowUpNote?: string; // Compte-rendu de la dernière relance
  referralCount?: number; // Nombre de clients parrainés (B2B)
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export type LoyaltyTierId = 'STANDARD' | 'SILVER' | 'GOLD';

export interface CustomerMachine {
  id: string;
  brand: string; // Ex: Caterpillar, Komatsu, Volvo
  model: string; // Ex: 320D, 966H, D6R
  serialNumber?: string;
  notes?: string; // Ex: Kit filtres tous les 2 mois
  addedAt: string;
}

export interface LoyaltyTierRule {
  id: LoyaltyTierId;
  label: string;
  minSalesCount12m: number; // Fréquence min de ventes sur 12 mois glissants
  minAnnualSpend: number; // OU CA net min sur 12 mois glissants (FCFA)
  discountPercent: number; // Remise permanente comptoir (%)
  rfaPercent: number; // Ristourne fin de période / annuelle (%)
  paymentTermsDays: number; // Délai de paiement recommandé (jours)
  suggestedCreditLimit: number; // Plafond crédit recommandé (FCFA)
}

export interface LoyaltyPolicyConfig {
  enabled: boolean;
  autoApplyDiscountInPos: boolean; // Appliquer auto la remise en Nouvelle Vente
  creditLimitMode: 'OFF' | 'WARN' | 'BLOCK'; // Contrôle plafond de crédit en vente
  cashPromptDiscountPercent: number; // Escompte paiement comptant (%)
  pointsPerAmount: number; // Montant en FCFA pour gagner 1 point fidélité (ex: 10000)
  inactiveAlertDays: number; // Jours sans achat avant alerte relance (ex: 45)
  quoteFollowUpDays: number; // Jours avant relance devis en attente (ex: 3)
  returnPolicyDays: number; // Politique d'échange pièce non montée (jours, ex: 14)
  tiers: {
    STANDARD: LoyaltyTierRule;
    SILVER: LoyaltyTierRule;
    GOLD: LoyaltyTierRule;
  };
  updatedAt?: string;
}

export interface SaleItem {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  unit: string;
  quantity: number;
  unitCost: number; // Coût d'achat (pour calcul marge)
  catalogUnitPrice: number; // Prix catalogue officiel
  unitPrice: number; // Prix unitaire appliqué
  discountPercent: number; // 0 à 100
  discountAmount: number; // En FCFA
  totalLine: number; // (quantity * unitPrice) - discountAmount
  isPriceOverridden?: boolean;
  overriddenReason?: string;
  selectedBrandOfferId?: string; // Id de l'offre marque sélectionnée
  brandReference?: string; // Référence spécifique de la marque vendue
  sourceWarehouseId?: string; // Magasin d'origine sélectionné lors de la vente
  sourceWarehouseName?: string; // Nom du magasin d'origine
  sourceLocation?: string; // Emplacement rayon dans ce magasin
  sourceLocationSlotId?: string; // Identifiant du lot d'emplacement prélevé
  sourcePackaging?: string; // Conditionnement prélevé (ex: Sachet, Paquet)
}

export type SaleStatus = 'VALIDATED' | 'CANCELLED' | 'REFUNDED';
export type PaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';

export interface PaymentRecord {
  id: string;
  date: string;
  saleId?: string;
  customerId?: string;
  customerName?: string;
  paymentType?: 'REGLEMENT_CREANCE' | 'ACOMPTE_CLIENT';
  cashSessionId?: string;
  warehouseId: string;
  method: PaymentMethod;
  amount: number; // En FCFA
  userId: string;
  userName: string;
  reference?: string; // N° transaction Wave / Orange Money / Chèque / Note Direction
  notes?: string;
  directionConfirmationStatus?: 'PENDING' | 'CONFIRMED'; // Validation par la Direction (Option B)
  directionConfirmedAt?: string;
  directionConfirmedBy?: string;
  directionConfirmedByName?: string;
}

export interface Sale {
  id: string; // Ex: VTE-2026-0001
  receiptNumber: string; // Ex: REC-2026-0001
  date: string; // ISO
  warehouseId: string;
  warehouseName: string;
  userId: string;
  userName: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  items: SaleItem[];
  subtotal: number; // Avant remises
  totalDiscount: number;
  totalAmount: number; // Net à payer
  totalCost: number; // Coût d'achat global pour marge
  totalPaid: number; // Montant effectivement réglé
  remainingDue: number; // Solde dû = totalAmount - totalPaid
  paymentStatus: PaymentStatus;
  status: SaleStatus;
  notes?: string;
  cashSessionId?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelledReason?: string;
  refundedAmount?: number;
  returns?: SaleReturn[];
  isHistoricalFrozen?: boolean; // Vente enregistrée avec gel de stock
  updatedAt?: string;
}

export interface SaleReturnItem {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  quantity: number;
  unitPrice: number;
  totalRefund: number;
  warehouseId: string;
  sourceLocationSlotId?: string;
  sourceLocation?: string;
  sourcePackaging?: string;
  reason: 'DEFECTIVE' | 'WRONG_ITEM' | 'CUSTOMER_RETRACTION' | 'OTHER';
  reasonDetail?: string;
}

export interface SaleReturn {
  id: string; // Ex: RET-2026-0001
  returnNumber: string; // Ex: AVOIR-2026-0001
  date: string;
  saleId: string;
  saleReceiptNumber: string;
  customerId?: string;
  customerName: string;
  warehouseId: string;
  warehouseName: string;
  userId: string;
  userName: string;
  items: SaleReturnItem[];
  totalRefundAmount: number;
  refundMethod: 'ESPECES' | 'WAVE' | 'ORANGE_MONEY' | 'AVOIR_CLIENT' | 'RETOUR_STOCK_SEUL';
  cashSessionId?: string;
  notes?: string;
  debtDeducted?: number; // Montant déduit de la créance / crédit client
  cashRefunded?: number; // Montant effectivement remboursé ou reversé
}

export interface ProcessSaleReturnParams {
  saleId: string;
  items: {
    articleId: string;
    brand?: string;
    saleItemIndex?: number;
    quantity: number;
    reason: 'DEFECTIVE' | 'WRONG_ITEM' | 'CUSTOMER_RETRACTION' | 'OTHER';
    reasonDetail?: string;
    warehouseId?: string;
    sourceLocationSlotId?: string;
    sourceLocation?: string;
    sourcePackaging?: string;
  }[];
  refundMethod: 'ESPECES' | 'WAVE' | 'ORANGE_MONEY' | 'AVOIR_CLIENT' | 'RETOUR_STOCK_SEUL';
  notes?: string;
}

export interface UpdateSaleParams {
  saleId: string;
  date?: string;
  warehouseId?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  totalPaid?: number;
  paymentMethod?: PaymentMethod;
  extraDiscount?: number;
  /** When true, updatedItems represent only the active (non-returned) quantities after deducting sale.returns */
  itemsAreNetAfterReturns?: boolean;
  updatedItems?: {
    articleId: string;
    mainReference?: string;
    designation?: string;
    unit?: string;
    brand: string;
    quantity: number;
    unitPrice: number;
    unitCost?: number;
    catalogUnitPrice?: number;
    discountPercent?: number;
    discountAmount?: number;
    sourceWarehouseId?: string;
    sourceWarehouseName?: string;
    sourceLocation?: string;
    sourceLocationSlotId?: string;
    sourcePackaging?: string;
    brandReference?: string;
    selectedBrandOfferId?: string;
  }[];
}

export type CashSessionStatus = 'OPEN' | 'FROZEN' | 'CLOSED';

export interface CashSession {
  id: string; // Ex: CS-2026-0001
  warehouseId: string;
  warehouseName: string;
  openedAt: string;
  openedByUserId: string;
  openedByUserName: string;
  initialCashFloat: number; // Fond de caisse espèces en FCFA
  closedAt?: string;
  closedByUserId?: string;
  closedByUserName?: string;
  status: CashSessionStatus;
  countedCash: number | null; // Montant espèces compté lors de la clôture
  theoreticalCash: number; // Fond initial + encaissements espèces - sorties/remboursements espèces
  cashVariance: number; // countedCash - theoreticalCash
  varianceJustification?: string;
  notes?: string;
  /** Si status === 'FROZEN', identifiant de la caisse réouverte qui suspend temporairement celle-ci */
  frozenByReopenedSessionId?: string;
  frozenAt?: string;
  /** Indique si cette session a été réouverte pour correction administrative */
  isReopenedForCorrection?: boolean;
  reopenedFromClosedAt?: string;
  /** Identifiant de la caisse en cours qui a été gelée à l'ouverture de cette correction */
  suspendedSessionId?: string;
}

export type CashMovementType =
  | 'VENTE_ESPECES'
  | 'VENTE_DIGITAL'
  | 'REGLEMENT_CREANCE'
  | 'ACOMPTE_CLIENT'
  | 'DEPENSE'
  | 'REMBOURSEMENT'
  | 'APPORT_ESPECES'
  | 'RETRAIT_BANQUE'
  | 'TRANSFERT_ELECTRONIQUE_TIROIR';

export interface CashMovement {
  id: string; // Ex: CSM-2026-0001
  cashSessionId: string;
  warehouseId: string;
  date: string;
  type: CashMovementType;
  method: PaymentMethod;
  amount: number; // En FCFA (toujours positif)
  isCashInDrawer: boolean; // TRUE uniquement pour ESPECES physiques !
  direction: 'IN' | 'OUT';
  reason: string;
  saleId?: string;
  customerId?: string;
  documentRef?: string;
  userId: string;
  userName: string;
  notes?: string;
}

// ====================================================================
// MODULE IMPORTATION EXCEL / CSV
// ====================================================================

export type ImportMode =
  | 'INITIAL_IMPORT'
  | 'CATALOG_UPDATE'
  | 'PRICING_UPDATE'
  | 'CATALOG_IMPORT'
  | 'STOCK_IMPORT';

export interface ImportFieldMapping {
  mainReference: string; // Nom de la colonne dans le fichier
  designation: string;
  description?: string; // Colonne Description (Import Catalogue)
  brand?: string;
  equivalentReferences?: string; // Références équivalentes / cross-references
  category?: string;
  initialQuantity?: string;
  purchasePrice?: string;
  salePrice?: string;
  invoiceNumber?: string; // Numéro de facture de commande (Import Stock)
  preferredSupplier?: string;
  warehouse?: string;
  physicalLocation?: string; // Emplacement (Rayonnage / Étagère / Case)
  rack?: string;
  shelf?: string;
  bin?: string;
  minStockThreshold?: string;
  barcode?: string;
  imageUrl?: string;
}

export interface ParsedImportRow {
  rowIndex: number;
  raw: Record<string, any>;
  mainReference: string;
  designation: string;
  description?: string;
  brand: string;
  equivalentReferences?: string[];
  category: ArticleCategory;
  initialQuantity: number;
  purchasePrice: number;
  salePrice: number;
  invoiceNumber?: string;
  preferredSupplier?: string;
  warehouseId?: string;
  warehouseName?: string;
  physicalLocation: string;
  rack?: string;
  shelf?: string;
  bin?: string;
  minStockThreshold: number;
  barcode?: string;
  imageUrl?: string;
  hasDesignation?: boolean;
  hasDescription?: boolean;
  hasEquivalents?: boolean;
  hasMinThreshold?: boolean;
  hasQuantity?: boolean;
  hasPurchasePrice?: boolean;
  hasSalePrice?: boolean;
  hasLocation?: boolean;
  hasInvoiceNumber?: boolean;
  status: 'VALID' | 'WARNING' | 'ERROR';
  errors: string[];
  warnings: string[];
  isDuplicateInCatalog: boolean;
  existingArticleId?: string;
}

export interface ImportResultReport {
  timestamp: string;
  mode: ImportMode;
  fileName: string;
  totalRows: number;
  uniqueReferencesCount: number; // Références uniques traitées (comptées 1 seule fois)
  brandOffersCreatedCount: number; // Déclinaisons de marques / constructeurs associées
  createdArticles: number;
  updatedArticles: number;
  skippedArticles: number;
  rejectedRows: number;
  createdMovements: number;
  positiveStockEntriesCount: number;
  totalQuantityImported: number;
  errors: string[];
  rejectedDetails?: Array<{ row: number; reference: string; reason: string }>;
}

// ====================================================================
// MODULE COMMANDES FOURNISSEURS
// ====================================================================

export type SupplierOrderStatus =
  | 'DRAFT'
  | 'TO_ORDER'
  | 'ORDERED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CANCELLED';

export interface SupplierOrderItem {
  id: string;
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  unit: string;
  stockAvailable: number;
  minThreshold: number;
  suggestedQty: number;
  quantityOrdered: number;
  quantityReceived: number;
  purchasePrice: number;
  lineTotal: number;
}

export interface SupplierOrder {
  id: string; // Ex: CMD-2026-0001
  orderNumber: string;
  date: string; // ISO
  supplierName: string;
  supplierContact?: string;
  supplierEmail?: string;
  targetWarehouseId: string;
  targetWarehouseName: string;
  status: SupplierOrderStatus;
  items: SupplierOrderItem[];
  additionalFees: number; // Frais de transport, douane, etc.
  totalAmount: number; // Somme des lignes + frais
  notes?: string;
  createdAt: string;
  createdById: string;
  createdByName: string;
  orderedAt?: string;
  expectedDeliveryDate?: string;
  lastReceivedAt?: string;
  cancelledAt?: string;
  cancelledReason?: string;
}

// ====================================================================
// MODULE FOURNISSEURS & DEVIS / PROFORMAS
// ====================================================================

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  country?: string;
  brandsHandled: string[];
  notes?: string;
  createdAt: string;
}

export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'CONVERTED';

export interface QuoteItem {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  unit: string;
  quantity: number;
  unitCost: number;
  catalogUnitPrice: number;
  unitPrice: number;
  discountPercent: number;
  discountAmount: number;
  totalLine: number;
}

export interface Quote {
  id: string; // Ex: DEV-2026-0001
  quoteNumber: string;
  date: string;
  validUntil: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  warehouseId: string;
  warehouseName: string;
  status: QuoteStatus;
  items: QuoteItem[];
  subtotal: number;
  totalDiscount: number;
  totalAmount: number;
  notes?: string;
  terms?: string;
  createdAt: string;
  createdById: string;
  createdByName: string;
  convertedSaleId?: string;
}

// ====================================================================
// FILE D'ATTENTE DE RÉAPPROVISIONNEMENT BOUTIQUE (TEMPS RÉEL)
// ====================================================================

export interface ReplenishmentQueueItem {
  id: string;
  targetWarehouseId: string;
  sourceWarehouseId: string;
  articleId: string;
  quantity: number;
  addedByUserId: string;
  addedByUserName: string;
  addedAt: string;
  updatedAt: string;
  notes?: string;
}

// ====================================================================
// VENTES MISES EN ATTENTE AU GUICHET (SYNCHRONISÉES EN TEMPS RÉEL)
// ====================================================================

export interface SavedSaleDraftItem {
  articleId: string;
  quantity: number;
  unitPrice: number;
  catalogPrice: number;
  discountPercent: number;
  discountAmount: number;
  isPriceOverridden: boolean;
  overriddenReason?: string;
  selectedBrandOfferId?: string;
  sourceWarehouseId?: string;
  sourceWarehouseName?: string;
  sourceLocation?: string;
  sourceLocationSlotId?: string;
  sourcePackaging?: string;
}

export interface SavedSaleDraft {
  id: string;
  createdAt: string;
  updatedAt?: string;
  createdByUserId?: string;
  createdByUserName?: string;
  customerType: 'REGISTERED' | 'WALK_IN';
  selectedCustomerId: string;
  customerDisplayName: string;
  walkInName: string;
  walkInPhone: string;
  orderRef: string;
  saleNotes: string;
  globalDiscountMode: 'PERCENT' | 'MANUAL';
  globalDiscountPercent: number;
  globalDiscountManual: number;
  items: SavedSaleDraftItem[];
  subtotal: number;
  netTotal: number;
}
