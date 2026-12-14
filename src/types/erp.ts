export type UserRole =
  | 'admin'
  | 'vendedor'
  | 'estoquista'
  | 'caixa'
  | 'tecnico'
  | 'financeiro';

export type PermissionKey =
  | 'canSell'
  | 'canDirectSale'
  | 'canManageStock'
  | 'canSeparateOrders'
  | 'canDoInventoryBalance'
  | 'canAccessCashier'
  | 'canReconcileCashier'
  | 'canCancelReopenSale'
  | 'canAccessFinancial'
  | 'canEmitFiscal'
  | 'canViewServiceSchedule'
  | 'canManageAllSchedules'
  | 'canManageClients'
  | 'canViewAllStaffRecords'
  | 'canManageUsers'
  | 'canManageSettings';

export type PermissionsMap = Record<PermissionKey, boolean>;

export const PERMISSION_LABELS: Array<{ key: PermissionKey; label: string; group: string }> = [
  { key: 'canSell', label: 'Vender e gerar orçamentos', group: 'Comercial' },
  { key: 'canDirectSale', label: 'Venda direta sem fila de separação', group: 'Comercial' },
  { key: 'canManageClients', label: 'Cadastrar clientes e dados de automação', group: 'Comercial' },
  { key: 'canManageStock', label: 'Gerenciar produtos, marcas, fornecedores e XML', group: 'Estoque' },
  { key: 'canSeparateOrders', label: 'Separar e carimbar ordens no estoque', group: 'Estoque' },
  { key: 'canDoInventoryBalance', label: 'Realizar balanço de estoque', group: 'Estoque' },
  { key: 'canAccessCashier', label: 'Operar Caixa e emitir cupom não fiscal', group: 'Caixa & Vendas' },
  { key: 'canReconcileCashier', label: 'Fazer conciliação e fechamento de caixa', group: 'Caixa & Vendas' },
  { key: 'canCancelReopenSale', label: 'Reabrir ou cancelar vendas', group: 'Caixa & Vendas' },
  { key: 'canAccessFinancial', label: 'Acessar financeiro, despesas e recibos de vale', group: 'Financeiro' },
  { key: 'canEmitFiscal', label: 'Emitir e consultar notas fiscais (A1)', group: 'Fiscal' },
  { key: 'canViewServiceSchedule', label: 'Ver sua própria agenda de serviços', group: 'Serviços & RH' },
  { key: 'canManageAllSchedules', label: 'Gerenciar agenda de todos os técnicos', group: 'Serviços & RH' },
  { key: 'canViewAllStaffRecords', label: 'Ver ponto, vales e comissões de toda equipe', group: 'Serviços & RH' },
  { key: 'canManageUsers', label: 'Cadastrar usuários e alterar privilégios', group: 'Administração' },
  { key: 'canManageSettings', label: 'Configurar loja, logo, Pix e certificado A1', group: 'Administração' },
];

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  vendedor: 'Vendedor',
  estoquista: 'Estoquista',
  caixa: 'Operador de Caixa',
  tecnico: 'Técnico / Eletricista',
  financeiro: 'Financeiro',
};

export function getDefaultPermissionsForRole(role: UserRole): PermissionsMap {
  const base: PermissionsMap = {
    canSell: false,
    canDirectSale: false,
    canManageStock: false,
    canSeparateOrders: false,
    canDoInventoryBalance: false,
    canAccessCashier: false,
    canReconcileCashier: false,
    canCancelReopenSale: false,
    canAccessFinancial: false,
    canEmitFiscal: false,
    canViewServiceSchedule: true,
    canManageAllSchedules: false,
    canManageClients: false,
    canViewAllStaffRecords: false,
    canManageUsers: false,
    canManageSettings: false,
  };

  if (role === 'admin') {
    (Object.keys(base) as PermissionKey[]).forEach((k) => {
      base[k] = true;
    });
    return base;
  }
  if (role === 'vendedor') {
    return {
      ...base,
      canSell: true,
      canManageClients: true,
      canManageAllSchedules: true,
    };
  }
  if (role === 'estoquista') {
    return {
      ...base,
      canManageStock: true,
      canSeparateOrders: true,
      canDoInventoryBalance: true,
    };
  }
  if (role === 'caixa') {
    return {
      ...base,
      canAccessCashier: true,
      canReconcileCashier: true,
      canEmitFiscal: true,
      canManageClients: true,
    };
  }
  if (role === 'tecnico') {
    return {
      ...base,
      canViewServiceSchedule: true,
    };
  }
  if (role === 'financeiro') {
    return {
      ...base,
      canAccessFinancial: true,
      canReconcileCashier: true,
      canViewAllStaffRecords: true,
      canEmitFiscal: true,
    };
  }
  return base;
}

export interface CertA1Metadata {
  subjectCN: string;
  cnpj: string;
  issuer: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  status: 'valido' | 'vencido';
  uploadedAt: string;
}

export interface PaymentGatewayConfig {
  pixFeePct: number;
  debitFeePct: number;
  creditCashFeePct: number;
  creditInstallmentFeePct: number;
  infinitePayHandleLabel?: string;
  mpEnabled?: boolean;
  infinitePayEnabled?: boolean;
  defaultOnlineProvider?: 'mercadopago' | 'infinitepay';
}

export interface StoreSettings {
  id: string;
  storeName: string;
  tradeName?: string;
  cnpj?: string;
  stateRegistration?: string;
  municipalRegistration?: string;
  taxRegime?: 'simples_nacional' | 'regime_normal';
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  pixKey?: string;
  pixType?: string;
  logoDataUrl?: string;
  expenseCategories: string[];
  certA1?: CertA1Metadata;
  paymentGatewayConfig?: PaymentGatewayConfig;
  updatedAt?: unknown;
}

export type AuthMode = 'sqlite' | 'operator';

export interface StaffMember {
  uid: string;
  username?: string;
  name: string;
  role: UserRole;
  specialty?: string;
  active: boolean;
  commissionSalePct: number;
  commissionServicePct: number;
  permissions: PermissionsMap;
  email?: string;
  phone?: string;
  cpf?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Brand {
  id: string;
  name: string;
  createdAt?: unknown;
}

export interface Supplier {
  id: string;
  name: string;
  cnpj?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const STORE_NICHES = [
  'Lustres',
  'Luminárias',
  'Interruptores Inteligentes',
  'Módulos de Automação',
  'Novas Soluções',
  'Materiais Elétricos',
] as const;

export type StoreNiche = (typeof STORE_NICHES)[number];

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  category?: string;
  description?: string;
  imageUrl?: string;
  showInStore?: boolean;
  brandId?: string;
  brandName?: string;
  supplierId?: string;
  supplierName?: string;
  ncm?: string;
  unit: string;
  costPrice: number;
  salePrice: number;
  stockQty: number;
  minStock: number;
  idealStock: number;
  aisle?: string;
  shelf?: string;
  bin?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Client {
  id: string;
  name: string;
  document?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  automationPlatform?: string;
  automationEmail?: string;
  automationPassword?: string;
  automationNotes?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LineItem {
  itemType: 'produto' | 'servico';
  productId?: string;
  sku?: string;
  name: string;
  brandName?: string;
  location?: string;
  unit: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface Quote {
  id: string;
  number: string;
  clientId?: string;
  clientName: string;
  clientDocument?: string;
  clientPhone?: string;
  clientAddress?: string;
  sellerUid: string;
  sellerName?: string;
  items: LineItem[];
  subtotal: number;
  discount: number;
  total: number;
  notes?: string;
  validUntil?: string;
  status: 'aberto' | 'aprovado' | 'convertido' | 'cancelado';
  convertedSaleId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Sale {
  id: string;
  number: string;
  originQuoteId?: string;
  clientId?: string;
  clientName: string;
  clientDocument?: string;
  sellerUid: string;
  sellerName?: string;
  technicianUid?: string;
  technicianName?: string;
  items: LineItem[];
  subtotal: number;
  discount: number;
  total: number;
  flowType: 'separacao' | 'direta';
  status: 'aguardando_separacao' | 'separado_carimbado' | 'pago' | 'reaberta' | 'cancelada';
  paymentMethod?: string;
  amountPaid?: number;
  separatedByUid?: string;
  separatedByName?: string;
  separatedAt?: string;
  stampedCode?: string;
  paidByUid?: string;
  paidAt?: string;
  cancelReason?: string;
  reopenReason?: string;
  fiscalInvoiceId?: string;
  nonFiscalReceiptNumber?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ServiceOrder {
  id: string;
  number: string;
  clientId?: string;
  clientName: string;
  clientPhone?: string;
  clientAddress?: string;
  technicianUid: string;
  technicianName?: string;
  scheduledDate: string;
  scheduledTime?: string;
  serviceType: string;
  description?: string;
  items?: LineItem[];
  laborValue: number;
  partsValue: number;
  totalValue: number;
  status: 'agendada' | 'em_andamento' | 'concluida' | 'cancelada';
  notes?: string;
  fiscalInvoiceId?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TimeEntry {
  id: string;
  employeeUid: string;
  employeeName: string;
  type: 'entrada' | 'saida_almoco' | 'retorno_almoco' | 'saida';
  selfieDataUrl: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  locationLabel?: string;
  recordedAt?: unknown;
}

export interface Advance {
  id: string;
  employeeUid: string;
  employeeName: string;
  amount: number;
  reason: string;
  receiptNumber: string;
  status: 'pago' | 'descontado';
  paidByUid: string;
  paidByName?: string;
  receiptSigned: boolean;
  createdAt?: unknown;
}

export interface Commission {
  id: string;
  employeeUid: string;
  employeeName: string;
  sourceType: 'venda' | 'servico' | 'abate_produto';
  sourceId?: string;
  sourceLabel: string;
  baseAmount: number;
  ratePct: number;
  amount: number;
  deductedProductId?: string;
  deductedProductName?: string;
  deductedQty?: number;
  status: 'pendente' | 'pago' | 'abatido';
  createdByUid: string;
  createdAt?: unknown;
}

export interface CashMovement {
  id: string;
  type: 'entrada' | 'saida';
  category: string;
  description: string;
  amount: number;
  paymentMethod?: string;
  referenceId?: string;
  sessionDate: string;
  createdByUid: string;
  createdByName?: string;
  createdAt?: unknown;
}

export interface CashSession {
  id: string;
  sessionDate: string;
  openedByUid: string;
  openedByName?: string;
  openingBalance: number;
  expectedBalance: number;
  countedBalance?: number;
  difference?: number;
  status: 'aberto' | 'conciliado';
  notes?: string;
  closedByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FiscalInvoiceItem {
  code?: string;
  name: string;
  ncm?: string;
  csosn?: string;
  cfop?: string;
  unit?: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface FiscalInvoice {
  id: string;
  docType: 'NFE' | 'NFSE' | 'NFE_GERAL';
  number: string;
  series?: string;
  accessKey: string;
  environment: 'homologacao' | 'producao';
  naturezaOperacao?: string;
  protocolNumber?: string;
  clientId?: string;
  clientName: string;
  clientDocument?: string;
  clientAddress?: string;
  clientCity?: string;
  clientState?: string;
  clientZipCode?: string;
  clientPhone?: string;
  paymentLabel?: string;
  freightMode?: '0' | '1' | '9';
  additionalInfo?: string;
  items?: FiscalInvoiceItem[];
  relatedSaleIds?: string[];
  relatedOsId?: string;
  totalValue: number;
  status: 'autorizada_homologacao' | 'autorizada_producao' | 'cancelada';
  signedWithCertCN?: string;
  xmlContent: string;
  cancelReason?: string;
  issuedByUid: string;
  createdAt?: unknown;
}

export interface StockAudit {
  id: string;
  title: string;
  responsibleUid: string;
  responsibleName?: string;
  itemsCount: number;
  divergentCount: number;
  totalDivergenceValue: number;
  summaryNotes?: string;
  createdAt?: unknown;
}

export interface StockAuditItem {
  id?: string;
  productId: string;
  productName: string;
  location?: string;
  systemQty: number;
  countedQty: number;
  diffQty: number;
  costPrice?: number;
}

export type MarketplaceChannel = 'mercadolivre' | 'shopify' | 'shopee' | 'tiktok';

export interface MarketplaceConnection {
  id: string;
  channel: MarketplaceChannel;
  channelLabel: string;
  status: 'conectado' | 'desconectado';
  mode?: 'oauth' | 'webhook';
  shopName?: string;
  shopDomain?: string;
  sellerId?: string;
  autoDeductStock?: boolean;
  autoPostAccounting?: boolean;
  autoPushStock?: boolean;
  lastSyncAt?: string;
  updatedAt?: string;
}

export interface MarketplaceListing {
  id: string;
  channel: MarketplaceChannel;
  productId: string;
  productName: string;
  internalSku: string;
  externalProductId: string;
  externalVariationId?: string;
  externalSku: string;
  externalTitle?: string;
  listingPrice?: number;
  syncStockEnabled: boolean;
  lastSyncedStock?: number;
  lastSyncStatus?: string;
  lastSyncedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceOrderItem {
  externalProductId: string;
  externalSku: string;
  title: string;
  qty: number;
  unitPrice: number;
  totalPrice: number;
  matchedProductId: string;
  matchedProductName: string;
  matchedSku: string;
  unitCost: number;
}

export interface MarketplaceOrder {
  id: string;
  channel: MarketplaceChannel;
  channelLabel: string;
  externalOrderId: string;
  orderNumber: string;
  buyerName: string;
  buyerDocument?: string;
  status: 'pendente' | 'pago' | 'enviado' | 'entregue' | 'cancelado' | 'devolvido';
  orderDate: string;
  items: MarketplaceOrderItem[];
  grossAmount: number;
  buyerShippingAmount: number;
  marketplaceFeeAmount: number;
  paymentProcessingFee: number;
  sellerShippingCost: number;
  subsidyOrDiscount: number;
  taxWithheld: number;
  totalChannelDeductions: number;
  netPayoutAmount: number;
  cogsCost: number;
  contributionMargin: number;
  payoutStatus: 'pendente' | 'liberado' | 'conciliado' | 'estornado';
  stockDeducted: boolean;
  stockRestored: boolean;
  accountingPosted: boolean;
  unmatchedSkus?: string[];
  source?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceSyncLog {
  id: string;
  channel: MarketplaceChannel | 'sistema';
  direction: 'inbound' | 'outbound';
  eventType: string;
  status: 'ok' | 'warning' | 'error';
  summary: string;
  referenceId?: string;
  createdAt?: unknown;
}

export type PaymentProvider = 'mercadopago' | 'infinitepay' | 'maquininha_pos';

export interface StoreOrderItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface PaymentTransaction {
  id: string;
  orderNumber: string;
  orderNsu: string;
  provider: PaymentProvider;
  source: 'loja_online' | 'link_cobranca' | 'maquininha_balcao';
  method: 'pix' | 'credito' | 'debito' | 'checkout_web';
  installments: number;
  cardBrand?: string;
  nsuCode?: string;
  status: 'pendente' | 'aprovado' | 'cancelado' | 'estornado';
  customerName: string;
  customerPhone?: string;
  customerDocument?: string;
  deliveryType?: 'retirada' | 'entrega';
  deliveryAddress?: string;
  notes?: string;
  items: StoreOrderItem[];
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  externalPaymentId?: string;
  invoiceSlug?: string;
  checkoutUrl?: string;
  pixQrCode?: string;
  pixQrCodeBase64?: string;
  receiptUrl?: string;
  saleId?: string;
  stockDeducted: boolean;
  financialPosted: boolean;
  paidAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}


