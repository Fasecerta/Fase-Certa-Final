import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { XMLParser } from 'fast-xml-parser';
import forge from 'node-forge';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getRedirectUri,
  renderOAuthCallbackHtml,
} from './oauthHelpers.ts';
import {
  CHANNEL_DISPLAY_NAMES,
  type MarketplaceChannel,
  type NormalizedMarketplaceOrderInput,
  VALID_MARKETPLACE_CHANNELS,
  buildProviderAuthorizeUrl,
  exchangeOAuthCodeForToken,
  getChannelEnvConfig,
  ingestMarketplaceOrder,
  isValidMarketplaceChannel,
  parseWebhookOrderPayload,
  pushStockToChannels,
  validateShopifyDomain,
  verifyWebhookSignature,
} from './marketplaceEngine.ts';
import {
  checkTransactionWithGatewayApi,
  confirmPaymentTransaction,
  createStoreOrderAndPayment,
  findTransactionByNsuOrExternal,
  getPaymentGatewayEnvStatus,
  recordPosMachineSale,
  verifyMercadoPagoPaymentWebhookSignature,
} from './paymentEngine.ts';
import {
  ALLOWED_COLLECTIONS,
  type BackupCategory,
  type CollectionMap,
  DEFAULT_ADMIN_EMAIL,
  type ErpCollectionName,
  type ErpStoreData,
  MASTER_ADMIN_UID,
  type ServerPermissionsMap,
  type ServerUserRole,
  SqliteErpStore,
  type StoredUserRecord,
  isAllowedCollection,
  isBackupCategory,
  sanitizeUser,
} from './sqliteStore.ts';
import {
  DEMO_BRANDS,
  DEMO_CLIENTS,
  DEMO_PRODUCTS,
  DEMO_STAFF,
  DEMO_SUPPLIERS,
} from '../src/lib/demoSeedData.ts';
import { buildVoltStoreManualInstruction } from '../src/lib/voltstoreManual.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

type UserRole = ServerUserRole;
type PermissionsMap = ServerPermissionsMap;

const VALID_ROLES: UserRole[] = [
  'admin',
  'vendedor',
  'estoquista',
  'caixa',
  'tecnico',
  'financeiro',
];

const DEFAULT_EXPENSE_CATEGORIES = [
  'Material de Limpeza',
  'Alimentação',
  'Abastecimento',
  'Vale Transporte',
];

function getDefaultPermissionsForRole(role: UserRole): PermissionsMap {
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
    Object.keys(base).forEach((k) => {
      base[k] = true;
    });
    return base;
  }
  if (role === 'vendedor') {
    return { ...base, canSell: true, canManageClients: true, canManageAllSchedules: true };
  }
  if (role === 'estoquista') {
    return { ...base, canManageStock: true, canSeparateOrders: true, canDoInventoryBalance: true };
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
    return { ...base, canViewServiceSchedule: true };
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

function createDefaultStoreSettings(): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    id: 'main',
    storeName: 'Fase Certa Soluções Inteligentes',
    tradeName: 'Fase Certa',
    cnpj: '',
    phone: '(62) 99397-7777',
    email: DEFAULT_ADMIN_EMAIL,
    address: 'Rua GO-040, Qd. 70, Lt. 49, Sala 2 — Setor Garavelo B',
    city: 'Aparecida de Goiânia',
    state: 'GO',
    zipCode: '',
    pixKey: '',
    pixType: 'CNPJ',
    logoDataUrl: '',
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    paymentGatewayConfig: {
      pixFeePct: 0.99,
      debitFeePct: 1.37,
      creditCashFeePct: 3.15,
      creditInstallmentFeePct: 5.39,
      infinitePayHandleLabel: '',
      mpEnabled: true,
      infinitePayEnabled: true,
      defaultOnlineProvider: 'mercadopago',
    },
    updatedAt: now,
  };
}

class HttpRouteError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface AuthenticatedActor {
  uid: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: PermissionsMap;
  isMaster: boolean;
}

interface AuthRequest extends express.Request {
  user?: AuthenticatedActor;
}

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'passwordHash',
  'masterPasswordHash',
]);

function sanitizeBackupValue(value: unknown, depth = 0): unknown {
  if (depth > 10) return null;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeBackupValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = sanitizeBackupValue(v, depth + 1);
    }
    return out;
  }
  return null;
}

// ---------- XML & Certificate A1 Helpers ----------
function extractCnpjFromText(text: string): string {
  const match14 = text.match(/(\d{14})/);
  if (match14) {
    const d = match14[1];
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
  }
  return '';
}

function parsePfxBuffer(pfxBase64: string, password: string) {
  const cleanBase64 = pfxBase64.includes(',') ? pfxBase64.split(',')[1] : pfxBase64;
  const derBytes = forge.util.decode64(cleanBase64);
  const asn1 = forge.asn1.fromDer(derBytes);
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const keyBags =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] || [];

  if (!certBags.length || !certBags[0].cert) {
    throw new Error('Nenhum certificado digital encontrado dentro do arquivo .pfx.');
  }
  if (!keyBags.length || !keyBags[0].key) {
    throw new Error('Chave privada A1 não encontrada dentro do arquivo .pfx.');
  }

  const cert = certBags[0].cert;
  const privateKey = keyBags[0].key;

  const subjectCN = String(cert.subject.getField('CN')?.value || 'Certificado A1');
  const issuerCN = String(
    cert.issuer.getField('CN')?.value || cert.issuer.getField('O')?.value || 'AC Soluti'
  );
  const validFrom = cert.validity.notBefore.toISOString();
  const validTo = cert.validity.notAfter.toISOString();
  const now = new Date();
  const daysRemaining = Math.ceil(
    (cert.validity.notAfter.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
  );

  let cnpj = extractCnpjFromText(subjectCN);
  if (!cnpj) {
    for (const attr of cert.subject.attributes) {
      const val = String(attr.value || '');
      const found = extractCnpjFromText(val);
      if (found) {
        cnpj = found;
        break;
      }
    }
  }

  return {
    cert,
    privateKey,
    metadata: {
      subjectCN,
      cnpj: cnpj || 'Não informado no CN',
      issuer: issuerCN,
      serialNumber: cert.serialNumber || '',
      validFrom,
      validTo,
      status: daysRemaining > 0 ? 'valido' : 'vencido',
      daysRemaining,
    },
  };
}

function buildNfeXml(payload: {
  docType: 'NFE' | 'NFSE' | 'NFE_GERAL';
  number: string;
  series: string;
  accessKey: string;
  environment?: 'homologacao' | 'producao';
  naturezaOperacao?: string;
  freightMode?: '0' | '1' | '9';
  paymentLabel?: string;
  store: {
    name?: string;
    cnpj?: string;
    ie?: string;
    im?: string;
    taxRegime?: string;
    address?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    phone?: string;
  };
  client: {
    name: string;
    document?: string;
    address?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    phone?: string;
  };
  items: Array<{
    code?: string;
    name: string;
    ncm?: string;
    csosn?: string;
    cfop?: string;
    unit?: string;
    qty: number;
    unitPrice: number;
    total: number;
  }>;
  totalValue: number;
  notes?: string;
}): string {
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const nowIso = new Date().toISOString();
  const isProd = payload.environment === 'producao';
  const tpAmb = isProd ? '1' : '2';
  const storeCnpj = (payload.store.cnpj || '').replace(/\D/g, '');
  const clientDoc = (payload.client.document || '').replace(/\D/g, '');
  const numericNf = (payload.number || '').replace(/\D/g, '') || '1';

  if (payload.docType === 'NFSE') {
    const serviceDesc = payload.items.map((i) => `${i.qty}x ${i.name}`).join('; ');
    return `<?xml version="1.0" encoding="UTF-8"?>
<CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd">
  <Nfse>
    <InfNfse Id="NFSe${esc(numericNf)}">
      <Numero>${esc(numericNf)}</Numero>
      <CodigoVerificacao>${esc(payload.accessKey.slice(0, 9))}</CodigoVerificacao>
      <DataEmissao>${nowIso}</DataEmissao>
      <Ambiente>${isProd ? 'PRODUCAO' : 'HOMOLOGACAO'}</Ambiente>
      <PrestadorServico>
        <RazaoSocial>${esc(payload.store.name || 'Loja')}</RazaoSocial>
        <Cnpj>${esc(storeCnpj)}</Cnpj>
        <InscricaoMunicipal>${esc(payload.store.im || '')}</InscricaoMunicipal>
        <Endereco>${esc(payload.store.address || '')} - ${esc(payload.store.city || '')}/${esc(payload.store.state || 'GO')}</Endereco>
      </PrestadorServico>
      <TomadorServico>
        <RazaoSocial>${esc(payload.client.name)}</RazaoSocial>
        <CpfCnpj>${esc(clientDoc)}</CpfCnpj>
        <Endereco>${esc(payload.client.address || '')}</Endereco>
      </TomadorServico>
      <Servico>
        <Valores>
          <ValorServicos>${payload.totalValue.toFixed(2)}</ValorServicos>
          <ValorLiquidoNfse>${payload.totalValue.toFixed(2)}</ValorLiquidoNfse>
        </Valores>
        <Discriminacao>${esc(serviceDesc)}${payload.notes ? ' | ' + esc(payload.notes) : ''}</Discriminacao>
      </Servico>
    </InfNfse>
  </Nfse>
</CompNfse>`;
  }

  const natOp =
    payload.naturezaOperacao ||
    (payload.docType === 'NFE_GERAL' ? 'VENDA CONSOLIDADA DE MERCADORIA' : 'VENDA DE MERCADORIA');
  const crt = payload.store.taxRegime === 'regime_normal' ? '3' : '1';
  const emitIe = (payload.store.ie || 'ISENTO').trim();
  const cUF = payload.accessKey.slice(0, 2) || '52';
  const serieNum = (payload.series || '1').replace(/\D/g, '') || '1';
  const sumProducts = payload.items.reduce((acc, it) => acc + Number(it.total || 0), 0);
  const vProdTot = sumProducts > 0 ? sumProducts : payload.totalValue;

  const detBlocks = payload.items
    .map(
      (item, idx) => `    <det nItem="${idx + 1}">
      <prod>
        <cProd>${esc(item.code || String(idx + 1))}</cProd>
        <cEAN>SEM GTIN</cEAN>
        <xProd>${esc(item.name)}</xProd>
        <NCM>${esc((item.ncm || '85369090').replace(/\D/g, '').padStart(8, '0').slice(0, 8))}</NCM>
        <CFOP>${esc(item.cfop || '5102')}</CFOP>
        <uCom>${esc(item.unit || 'UN')}</uCom>
        <qCom>${item.qty.toFixed(4)}</qCom>
        <vUnCom>${item.unitPrice.toFixed(4)}</vUnCom>
        <vProd>${item.total.toFixed(2)}</vProd>
        <cEANTrib>SEM GTIN</cEANTrib>
        <uTrib>${esc(item.unit || 'UN')}</uTrib>
        <qTrib>${item.qty.toFixed(4)}</qTrib>
        <vUnTrib>${item.unitPrice.toFixed(4)}</vUnTrib>
        <indTot>1</indTot>
      </prod>
      <imposto>
        <ICMS>
          <ICMSSN102>
            <orig>0</orig>
            <CSOSN>${esc(item.csosn || '102')}</CSOSN>
          </ICMSSN102>
        </ICMS>
      </imposto>
    </det>`
    )
    .join('\n');

  const destDocTag =
    clientDoc.length === 11
      ? `<CPF>${esc(clientDoc)}</CPF>`
      : clientDoc.length === 14
        ? `<CNPJ>${esc(clientDoc)}</CNPJ>`
        : `<CNPJ_CPF>${esc(clientDoc)}</CNPJ_CPF>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe">
  <infNFe Id="NFe${esc(payload.accessKey)}" versao="4.00">
    <ide>
      <cUF>${esc(cUF)}</cUF>
      <natOp>${esc(natOp)}</natOp>
      <mod>55</mod>
      <serie>${esc(serieNum)}</serie>
      <nNF>${esc(numericNf)}</nNF>
      <dhEmi>${nowIso}</dhEmi>
      <tpNF>1</tpNF>
      <idDest>1</idDest>
      <tpImp>1</tpImp>
      <tpEmis>1</tpEmis>
      <tpAmb>${tpAmb}</tpAmb>
      <finNFe>1</finNFe>
      <indFinal>1</indFinal>
      <indPres>1</indPres>
    </ide>
    <emit>
      <CNPJ>${esc(storeCnpj)}</CNPJ>
      <xNome>${esc(payload.store.name || 'Loja')}</xNome>
      <enderEmit>
        <xLgr>${esc(payload.store.address || '')}</xLgr>
        <xMun>${esc(payload.store.city || '')}</xMun>
        <UF>${esc(payload.store.state || 'GO')}</UF>
        <CEP>${esc((payload.store.zipCode || '').replace(/\D/g, ''))}</CEP>
        <fone>${esc((payload.store.phone || '').replace(/\D/g, ''))}</fone>
      </enderEmit>
      <IE>${esc(emitIe)}</IE>
      <CRT>${crt}</CRT>
    </emit>
    <dest>
      ${destDocTag}
      <xNome>${esc(payload.client.name)}</xNome>
      <enderDest>
        <xLgr>${esc(payload.client.address || 'Não informado')}</xLgr>
        <xMun>${esc(payload.client.city || payload.store.city || '')}</xMun>
        <UF>${esc(payload.client.state || payload.store.state || 'GO')}</UF>
        <CEP>${esc((payload.client.zipCode || '').replace(/\D/g, ''))}</CEP>
        <fone>${esc((payload.client.phone || '').replace(/\D/g, ''))}</fone>
      </enderDest>
      <indIEDest>9</indIEDest>
    </dest>
${detBlocks}
    <total>
      <ICMSTot>
        <vBC>0.00</vBC>
        <vICMS>0.00</vICMS>
        <vBCST>0.00</vBCST>
        <vST>0.00</vST>
        <vProd>${vProdTot.toFixed(2)}</vProd>
        <vFrete>0.00</vFrete>
        <vSeg>0.00</vSeg>
        <vDesc>0.00</vDesc>
        <vII>0.00</vII>
        <vIPI>0.00</vIPI>
        <vPIS>0.00</vPIS>
        <vCOFINS>0.00</vCOFINS>
        <vOutro>0.00</vOutro>
        <vNF>${payload.totalValue.toFixed(2)}</vNF>
      </ICMSTot>
    </total>
    <transp>
      <modFrete>${esc(payload.freightMode || '9')}</modFrete>
    </transp>
    <pag>
      <detPag>
        <tPag>99</tPag>
        <vPag>${payload.totalValue.toFixed(2)}</vPag>
      </detPag>
    </pag>
    <infAdic>
      <infCpl>${esc(payload.notes || 'Documento emitido conforme legislação vigente.')}</infCpl>
    </infAdic>
  </infNFe>
</NFe>`;
}

// ---------- ERP Store Mutation Evaluator ----------
function applySentinels(
  existingDoc: Record<string, unknown>,
  incoming: Record<string, unknown>,
  nowIso: string
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && '__op' in (v as Record<string, unknown>)) {
      const opObj = v as { __op: string; value?: unknown };
      if (opObj.__op === 'serverTimestamp') {
        result[k] = nowIso;
      } else if (opObj.__op === 'increment') {
        const cur = Number(existingDoc[k] ?? 0) || 0;
        const delta = Number(opObj.value ?? 0) || 0;
        result[k] = Number((cur + delta).toFixed(4));
      } else {
        result[k] = v;
      }
    } else {
      result[k] = v;
    }
  }
  return result;
}

function actorHasPerm(actor: AuthenticatedActor, perm: string): boolean {
  if (actor.isMaster || actor.role === 'admin') return true;
  return Boolean(actor.permissions?.[perm]);
}

function canManageBackupAndSeed(actor: AuthenticatedActor): boolean {
  return actor.isMaster || actor.role === 'admin' || Boolean(actor.permissions?.canManageSettings);
}

function canManageStaff(actor: AuthenticatedActor): boolean {
  return actor.isMaster || actor.role === 'admin' || Boolean(actor.permissions?.canManageUsers);
}

function isWriteAllowed(
  actor: AuthenticatedActor,
  collectionName: ErpCollectionName,
  opType: 'set' | 'update' | 'delete',
  existingDoc: Record<string, unknown> | undefined,
  incomingData: Record<string, unknown>
): boolean {
  if (actor.role === 'admin') return true;
  switch (collectionName) {
    case 'store_settings':
      return (
        actorHasPerm(actor, 'canManageSettings') ||
        actorHasPerm(actor, 'canAccessFinancial') ||
        actorHasPerm(actor, 'canEmitFiscal')
      );
    case 'staff_directory':
      return actorHasPerm(actor, 'canManageUsers');
    case 'brands':
    case 'suppliers':
    case 'stock_audits':
    case 'stock_audit_items':
    case 'xml_imports':
      return actorHasPerm(actor, 'canManageStock') || actorHasPerm(actor, 'canDoInventoryBalance');
    case 'products':
      return (
        actorHasPerm(actor, 'canManageStock') ||
        actorHasPerm(actor, 'canDoInventoryBalance') ||
        actorHasPerm(actor, 'canSell') ||
        actorHasPerm(actor, 'canAccessCashier') ||
        actorHasPerm(actor, 'canAccessFinancial') ||
        actorHasPerm(actor, 'canCancelReopenSale')
      );
    case 'clients':
      return actorHasPerm(actor, 'canManageClients') || actorHasPerm(actor, 'canSell');
    case 'quotes':
      return actorHasPerm(actor, 'canSell') || actorHasPerm(actor, 'canAccessCashier');
    case 'sales':
      return (
        actorHasPerm(actor, 'canSell') ||
        actorHasPerm(actor, 'canSeparateOrders') ||
        actorHasPerm(actor, 'canAccessCashier') ||
        actorHasPerm(actor, 'canCancelReopenSale') ||
        actorHasPerm(actor, 'canEmitFiscal')
      );
    case 'service_orders':
      if (actorHasPerm(actor, 'canManageAllSchedules')) return true;
      if (opType === 'update' && existingDoc && existingDoc.technicianUid === actor.uid) {
        return true;
      }
      return false;
    case 'time_entries':
      if (actorHasPerm(actor, 'canViewAllStaffRecords')) return true;
      return opType === 'set' && incomingData.employeeUid === actor.uid;
    case 'advances':
      return actorHasPerm(actor, 'canAccessFinancial');
    case 'commissions':
      return (
        actorHasPerm(actor, 'canAccessFinancial') ||
        actorHasPerm(actor, 'canAccessCashier') ||
        actorHasPerm(actor, 'canManageAllSchedules') ||
        actorHasPerm(actor, 'canCancelReopenSale') ||
        actorHasPerm(actor, 'canViewServiceSchedule')
      );
    case 'cash_movements':
    case 'cash_sessions':
      return (
        actorHasPerm(actor, 'canAccessCashier') ||
        actorHasPerm(actor, 'canReconcileCashier') ||
        actorHasPerm(actor, 'canAccessFinancial')
      );
    case 'fiscal_invoices':
      return actorHasPerm(actor, 'canEmitFiscal');
    case 'marketplace_connections':
    case 'marketplace_listings':
    case 'marketplace_orders':
    case 'marketplace_sync_logs':
      return (
        actorHasPerm(actor, 'canManageStock') ||
        actorHasPerm(actor, 'canAccessFinancial') ||
        actorHasPerm(actor, 'canManageSettings')
      );
    case 'payment_transactions':
      return (
        actorHasPerm(actor, 'canAccessCashier') ||
        actorHasPerm(actor, 'canAccessFinancial') ||
        actorHasPerm(actor, 'canSell') ||
        actorHasPerm(actor, 'canManageSettings')
      );
    default:
      return false;
  }
}

export interface ExpressAppBundle {
  app: express.Express;
  sqliteDb: SqliteErpStore;
  dataDir: string;
  ephemeralStorage: boolean;
}

let cachedBundlePromise: Promise<ExpressAppBundle> | null = null;

export async function createExpressApp(): Promise<ExpressAppBundle> {
  let cachedGeminiClient: GoogleGenAI | null = null;
  let cachedGeminiKey = '';
  const getGeminiClient = (apiKey: string): GoogleGenAI => {
    if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
      cachedGeminiClient = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      cachedGeminiKey = apiKey;
    }
    return cachedGeminiClient;
  };

  // Resolve SQLite persistence directory:
  // 1) Explicit VOLTSTORE_DATA_DIR
  // 2) Vercel serverless fallback (/tmp/voltstore-data, because deployment root is read-only)
  // 3) Standard persistent local/server directory (.data)
  const customDataDirRaw = (process.env.VOLTSTORE_DATA_DIR || '').trim();
  const isVercelRuntime = Boolean(process.env.VERCEL);
  const dataDir = customDataDirRaw
    ? path.resolve(customDataDirRaw)
    : isVercelRuntime
      ? path.join(os.tmpdir(), 'voltstore-data')
      : path.resolve(projectRoot, '.data');
  const ephemeralStorage = isVercelRuntime && !customDataDirRaw;

  const sqliteDb = await SqliteErpStore.create({
    dataDir,
    isCustomDataDir: Boolean(customDataDirRaw),
    dbFilename: 'voltstore.db',
    getDefaultPermissions: getDefaultPermissionsForRole,
    createDefaultStoreSettings,
  });

  const createInitialErpStore = (): ErpStoreData => sqliteDb.createEmptyErpData();

  const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

  const hashPassword = (password: string): string => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
  };

  const verifyPassword = (password: string, stored: string): boolean => {
    const parts = stored.split(':');
    if (parts.length !== 2) return false;
    const [salt, storedHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(storedHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  };

  const signOperatorToken = (payload: {
    uid: string;
    username: string;
    role: UserRole;
  }): string => {
    const body = {
      ...payload,
      exp: Date.now() + 1000 * 60 * 60 * 24, // 24h
    };
    const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
    return `op.${encoded}.${sig}`;
  };

  const verifyOperatorToken = (
    token: string
  ): { uid: string; username: string; role: UserRole } | null => {
    if (!token.startsWith('op.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
        uid?: string;
        username?: string;
        role?: UserRole;
        exp?: number;
      };
      if (!parsed.uid || !parsed.exp || parsed.exp < Date.now()) return null;
      return {
        uid: parsed.uid,
        username: parsed.username || '',
        role: parsed.role || 'vendedor',
      };
    } catch {
      return null;
    }
  };

  const getMasterAdminProfile = () => {
    const master = sqliteDb.getMasterUser();
    return master ? sanitizeUser(master) : sqliteDb.getDefaultMasterProfile();
  };

  const ensureMasterInErpDirectory = () => {
    sqliteDb.ensureMasterInDirectory();
  };

  const requireAuth = (
    req: AuthRequest,
    res: express.Response,
    next: express.NextFunction
  ): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Token de autenticação ausente.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token || !token.startsWith('op.')) {
      res.status(401).json({ error: 'Sessão expirada ou token inválido.' });
      return;
    }

    const claims = verifyOperatorToken(token);
    if (!claims) {
      res.status(401).json({ error: 'Sessão expirada ou token inválido.' });
      return;
    }

    const found = sqliteDb.findUserByUid(claims.uid);
    if (!found || !found.active) {
      res.status(401).json({ error: 'Usuário desativado ou inexistente.' });
      return;
    }

    req.user = {
      uid: found.uid,
      username: found.username,
      name: found.name,
      email: found.email,
      role: found.role,
      permissions: { ...getDefaultPermissionsForRole(found.role), ...found.permissions },
      isMaster: found.isMaster || found.uid === MASTER_ADMIN_UID,
    };
    next();
  };

  const seedDemoIntoServerStore = (onlyIfEmpty: boolean) => {
    return sqliteDb.withTransaction(() => {
      sqliteDb.ensureDefaultStoreSettings();
      sqliteDb.ensureMasterInDirectory();

      const productCount = sqliteDb.countCollection('products');
      const clientCount = sqliteDb.countCollection('clients');
      const nonMasterStaffCount = sqliteDb.countNonMasterUsers();
      if (onlyIfEmpty && (productCount > 0 || clientCount > 0 || nonMasterStaffCount > 0)) {
        return {
          skipped: true,
          added: { brands: 0, suppliers: 0, products: 0, clients: 0, staff: 0 },
        };
      }

      const now = new Date().toISOString();
      const added = { brands: 0, suppliers: 0, products: 0, clients: 0, staff: 0 };

      for (const b of DEMO_BRANDS) {
        if (!sqliteDb.getRecord('brands', b.id)) {
          sqliteDb.upsertRecord('brands', b.id, { name: b.name, createdAt: now, updatedAt: now });
          added.brands += 1;
        }
      }

      for (const s of DEMO_SUPPLIERS) {
        if (!sqliteDb.getRecord('suppliers', s.id)) {
          sqliteDb.upsertRecord('suppliers', s.id, {
            name: s.name,
            cnpj: s.cnpj,
            phone: s.phone,
            email: s.email,
            address: s.address,
            notes: s.notes,
            createdAt: now,
            updatedAt: now,
          });
          added.suppliers += 1;
        }
      }

      for (const p of DEMO_PRODUCTS) {
        if (!sqliteDb.getRecord('products', p.id)) {
          const { id: _id, ...rest } = p;
          void _id;
          sqliteDb.upsertRecord('products', p.id, { ...rest, createdAt: now, updatedAt: now });
          added.products += 1;
        }
      }

      for (const c of DEMO_CLIENTS) {
        if (!sqliteDb.getRecord('clients', c.id)) {
          const { id: _id, ...rest } = c;
          void _id;
          sqliteDb.upsertRecord('clients', c.id, {
            ...rest,
            createdByUid: MASTER_ADMIN_UID,
            createdAt: now,
            updatedAt: now,
          });
          added.clients += 1;
        }
      }

      for (const st of DEMO_STAFF) {
        const existingByUid = sqliteDb.findUserByUid(st.uid);
        const existsByUsername = sqliteDb.isUsernameTaken(st.username);
        const permissions = getDefaultPermissionsForRole(st.role);
        if (!existingByUid && !existsByUsername) {
          const initialPass = st.cpf.replace(/\D/g, '').slice(0, 6);
          const safeEmail = st.email && !sqliteDb.isEmailTaken(st.email) ? st.email : '';
          const storedUser: StoredUserRecord = {
            uid: st.uid,
            username: st.username,
            email: safeEmail,
            name: st.name,
            role: st.role,
            specialty: st.specialty,
            cpf: st.cpf,
            phone: st.phone,
            active: true,
            commissionSalePct: st.commissionSalePct,
            commissionServicePct: st.commissionServicePct,
            permissions,
            passwordHash: hashPassword(initialPass),
            isMaster: false,
            createdAt: now,
            updatedAt: now,
          };
          sqliteDb.upsertUser(storedUser);
          added.staff += 1;
        } else if (existingByUid && !sqliteDb.getRecord('staff_directory', st.uid)) {
          sqliteDb.upsertRecord(
            'staff_directory',
            st.uid,
            sanitizeUser(existingByUid) as unknown as Record<string, unknown>
          );
          added.staff += 1;
        }
      }

      return { skipped: false, added };
    });
  };

  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  const defaultJsonParser = express.json({ limit: '6mb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/erp/backup/import' ||
      req.path === '/api/fiscal/parse-invoice-media' ||
      (req.path.startsWith('/api/webhooks/') && !req.path.startsWith('/api/webhooks/payments/'))
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // ---------- Authentication Routes (SQLite Username or Email + Password) ----------
  app.get('/api/auth/status', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      masterConfigured: sqliteDb.hasMasterPassword(),
      database: 'sqlite',
      ephemeralStorage,
    });
  });

  app.post('/api/auth/setup-master', (req, res) => {
    if (sqliteDb.hasMasterPassword()) {
      res.status(403).json({
        error: 'A senha do usuário Master Admin já foi configurada anteriormente.',
      });
      return;
    }
    const { password, email } = (req.body ?? {}) as { password?: string; email?: string };
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Defina uma senha inicial com pelo menos 6 caracteres.' });
      return;
    }
    const cleanEmail = typeof email === 'string' && email.trim() ? email.trim() : undefined;
    if (cleanEmail && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 140)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }

    const master = sqliteDb.setMasterPasswordHash(hashPassword(password), cleanEmail);
    const token = signOperatorToken({
      uid: master.uid,
      username: master.username,
      role: 'admin',
    });

    res.json({ ok: true, token, user: sanitizeUser(master) });
  });

  app.post('/api/auth/master-password', requireAuth, (req: AuthRequest, res) => {
    const actor = req.user;
    if (!actor || !actor.isMaster) {
      res.status(403).json({ error: 'Apenas o Administrador Master pode alterar esta senha.' });
      return;
    }

    const { currentPassword, newPassword, email } = (req.body ?? {}) as {
      currentPassword?: string;
      newPassword?: string;
      email?: string;
    };
    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'A nova senha do Admin deve ter entre 6 e 128 caracteres.' });
      return;
    }

    const master = sqliteDb.getMasterUser();
    if (!master || !master.passwordHash) {
      res.status(403).json({ error: 'Conta Master Admin ainda não inicializada.' });
      return;
    }
    if (
      typeof currentPassword !== 'string' ||
      !verifyPassword(currentPassword, master.passwordHash)
    ) {
      res.status(401).json({ error: 'A senha atual informada está incorreta.' });
      return;
    }

    let nextEmail = master.email;
    if (typeof email === 'string') {
      const trimmed = email.trim();
      if (trimmed && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || trimmed.length > 140)) {
        res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
        return;
      }
      if (trimmed && sqliteDb.isEmailTaken(trimmed, MASTER_ADMIN_UID)) {
        res.status(409).json({ error: 'Este e-mail já está em uso por outro colaborador.' });
        return;
      }
      nextEmail = trimmed;
    }

    const updated = sqliteDb.setMasterPasswordHash(hashPassword(newPassword), nextEmail);
    res.json({ ok: true, user: sanitizeUser(updated) });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = (req.body ?? {}) as {
      username?: string;
      email?: string;
      identifier?: string;
      password?: string;
    };
    const rawLogin =
      typeof body.identifier === 'string'
        ? body.identifier
        : typeof body.username === 'string'
          ? body.username
          : typeof body.email === 'string'
            ? body.email
            : '';
    const password = body.password;

    if (!rawLogin.trim() || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Informe usuário ou e-mail e senha.' });
      return;
    }

    const cleanLogin = rawLogin.trim();
    const matched = sqliteDb.findUserByLogin(cleanLogin);

    if (!matched) {
      if (cleanLogin.toLowerCase() === 'admin' && !sqliteDb.hasMasterPassword()) {
        res.status(403).json({
          code: 'MASTER_NOT_CONFIGURED',
          error: 'Crie a senha inicial do usuário Admin na aba "1º acesso Admin" antes de entrar.',
        });
        return;
      }
      res.status(401).json({ error: 'Usuário, e-mail ou senha incorretos.' });
      return;
    }

    if (!matched.active) {
      res.status(403).json({ error: 'Este usuário está bloqueado pelo administrador.' });
      return;
    }

    if (!verifyPassword(password, matched.passwordHash)) {
      res.status(401).json({ error: 'Usuário, e-mail ou senha incorretos.' });
      return;
    }

    const token = signOperatorToken({
      uid: matched.uid,
      username: matched.username,
      role: matched.role,
    });
    res.json({ ok: true, token, user: sanitizeUser(matched) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Não autenticado.' });
      return;
    }
    const found = sqliteDb.findUserByUid(req.user.uid);
    if (!found) {
      res.status(404).json({ error: 'Perfil não encontrado.' });
      return;
    }
    res.json({ ok: true, user: sanitizeUser(found) });
  });

  app.post('/api/auth/staff', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageStaff(req.user)) {
      res.status(403).json({ error: 'Sem permissão para cadastrar usuários.' });
      return;
    }

    const body = (req.body ?? {}) as {
      name?: string;
      username?: string;
      password?: string;
      role?: UserRole;
      specialty?: string;
      cpf?: string;
      phone?: string;
      email?: string;
      commissionSalePct?: number;
      commissionServicePct?: number;
      permissions?: PermissionsMap;
    };

    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim();
    const email = String(body.email || '').trim();
    const password = String(body.password || '');
    const role: UserRole = VALID_ROLES.includes(body.role as UserRole)
      ? (body.role as UserRole)
      : 'vendedor';

    if (!name) {
      res.status(400).json({ error: 'Informe o nome completo do colaborador.' });
      return;
    }
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({
        error:
          'O login de usuário deve ter entre 3 e 32 caracteres (letras, números, ponto, traço ou sublinhado).',
      });
      return;
    }
    if (username.toLowerCase() === 'admin') {
      res.status(400).json({ error: 'O login "Admin" é reservado ao Administrador Master.' });
      return;
    }
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 140)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({
        error: 'A senha do colaborador deve ter no mínimo 4 caracteres (ex: início do CPF).',
      });
      return;
    }
    if (sqliteDb.isUsernameTaken(username)) {
      res.status(409).json({ error: `O usuário "${username}" já está cadastrado.` });
      return;
    }
    if (email && sqliteDb.isEmailTaken(email)) {
      res.status(409).json({ error: `O e-mail "${email}" já está vinculado a outro usuário.` });
      return;
    }

    const now = new Date().toISOString();
    const uid = `op_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const permissions = {
      ...getDefaultPermissionsForRole(role),
      ...(body.permissions || {}),
    };

    const newUser: StoredUserRecord = {
      uid,
      username,
      email,
      name,
      role,
      specialty: String(body.specialty || '').trim(),
      cpf: String(body.cpf || '').trim(),
      phone: String(body.phone || '').trim(),
      active: true,
      commissionSalePct: Number(body.commissionSalePct) || 0,
      commissionServicePct: Number(body.commissionServicePct) || 0,
      permissions,
      passwordHash: hashPassword(password),
      isMaster: false,
      createdAt: now,
      updatedAt: now,
    };

    sqliteDb.upsertUser(newUser);
    res.status(201).json({ ok: true, user: sanitizeUser(newUser) });
  });

  app.patch('/api/auth/staff/:uid', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageStaff(req.user)) {
      res.status(403).json({ error: 'Sem permissão para editar usuários.' });
      return;
    }

    const targetUid = String(req.params.uid || '').trim();
    if (!targetUid || targetUid === MASTER_ADMIN_UID) {
      res.status(400).json({ error: 'O perfil do Administrador Master não pode ser alterado por aqui.' });
      return;
    }

    const existing = sqliteDb.findUserByUid(targetUid);
    if (!existing) {
      res.status(404).json({ error: 'Colaborador não encontrado.' });
      return;
    }

    const body = (req.body ?? {}) as {
      name?: string;
      role?: UserRole;
      specialty?: string;
      cpf?: string;
      phone?: string;
      email?: string;
      active?: boolean;
      commissionSalePct?: number;
      commissionServicePct?: number;
      permissions?: PermissionsMap;
      newPassword?: string;
    };

    const nextRole = body.role && VALID_ROLES.includes(body.role) ? body.role : existing.role;
    const nextEmail = typeof body.email === 'string' ? body.email.trim() : existing.email;
    if (nextEmail && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail) || nextEmail.length > 140)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }
    if (nextEmail && sqliteDb.isEmailTaken(nextEmail, targetUid)) {
      res.status(409).json({ error: `O e-mail "${nextEmail}" já está vinculado a outro usuário.` });
      return;
    }

    let nextPasswordHash = existing.passwordHash;
    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      if (body.newPassword.length < 4 || body.newPassword.length > 128) {
        res.status(400).json({ error: 'A nova senha deve ter no mínimo 4 caracteres.' });
        return;
      }
      nextPasswordHash = hashPassword(body.newPassword);
    }

    const updated: StoredUserRecord = {
      ...existing,
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
      email: nextEmail,
      role: nextRole,
      specialty: typeof body.specialty === 'string' ? body.specialty.trim() : existing.specialty,
      cpf: typeof body.cpf === 'string' ? body.cpf.trim() : existing.cpf,
      phone: typeof body.phone === 'string' ? body.phone.trim() : existing.phone,
      active: typeof body.active === 'boolean' ? body.active : existing.active,
      commissionSalePct:
        body.commissionSalePct !== undefined
          ? Number(body.commissionSalePct) || 0
          : existing.commissionSalePct,
      commissionServicePct:
        body.commissionServicePct !== undefined
          ? Number(body.commissionServicePct) || 0
          : existing.commissionServicePct,
      permissions: body.permissions ? { ...existing.permissions, ...body.permissions } : existing.permissions,
      passwordHash: nextPasswordHash,
      updatedAt: new Date().toISOString(),
    };

    sqliteDb.upsertUser(updated);
    res.json({ ok: true, user: sanitizeUser(updated) });
  });

  // ---------- Operator ERP Persistence & Server-side RBAC Routes ----------
  app.get('/api/erp/bootstrap', requireAuth, (req: AuthRequest, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Não autenticado.' });
      return;
    }

    ensureMasterInErpDirectory();
    const erp = sqliteDb.readAllCollections();
    const actor = req.user;
    const toList = (col: CollectionMap, idKey: 'id' | 'uid' = 'id') =>
      Object.entries(col).map(([docId, val]) => ({
        ...(val as Record<string, unknown>),
        [idKey]: docId,
      }));

    const canStockAudit =
      actorHasPerm(actor, 'canDoInventoryBalance') || actorHasPerm(actor, 'canManageStock');
    const canQuotes = actorHasPerm(actor, 'canSell') || actorHasPerm(actor, 'canAccessCashier');
    const canAllSchedules =
      actorHasPerm(actor, 'canManageAllSchedules') ||
      actorHasPerm(actor, 'canSell') ||
      actorHasPerm(actor, 'canEmitFiscal');
    const canAllStaff = actorHasPerm(actor, 'canViewAllStaffRecords');
    const canFinancial = actorHasPerm(actor, 'canAccessFinancial');
    const canCashier =
      actorHasPerm(actor, 'canAccessCashier') || actorHasPerm(actor, 'canReconcileCashier');
    const canFiscal = actorHasPerm(actor, 'canEmitFiscal');

    const sortByIsoDesc = (a: Record<string, unknown>, b: Record<string, unknown>, field: string) =>
      String(b[field] || '').localeCompare(String(a[field] || ''));
    const sortByNameAsc = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');

    const serviceOrders = toList(erp.service_orders)
      .filter((os) => canAllSchedules || os.technicianUid === actor.uid)
      .sort((a, b) => sortByIsoDesc(a, b, 'scheduledDate'));

    const timeEntries = toList(erp.time_entries)
      .filter((t) => canAllStaff || t.employeeUid === actor.uid)
      .sort((a, b) => sortByIsoDesc(a, b, 'recordedAt'));

    const advances = toList(erp.advances)
      .filter((a) => canAllStaff || canFinancial || a.employeeUid === actor.uid)
      .sort((a, b) => sortByIsoDesc(a, b, 'createdAt'));

    const commissions = toList(erp.commissions)
      .filter((c) => canAllStaff || canFinancial || c.employeeUid === actor.uid)
      .sort((a, b) => sortByIsoDesc(a, b, 'createdAt'));

    const canMarketplaces =
      actorHasPerm(actor, 'canManageStock') ||
      canFinancial ||
      actorHasPerm(actor, 'canManageSettings');

    res.json({
      ok: true,
      dataRevision: sqliteDb.getDataRevision(),
      storeSettings: erp.store_settings.main || createInitialErpStore().store_settings.main,
      staffList: toList(erp.staff_directory, 'uid').sort(sortByNameAsc),
      brands: toList(erp.brands).sort(sortByNameAsc),
      suppliers: toList(erp.suppliers).sort(sortByNameAsc),
      products: toList(erp.products).sort(sortByNameAsc),
      clients: toList(erp.clients).sort(sortByNameAsc),
      sales: toList(erp.sales).sort((a, b) => sortByIsoDesc(a, b, 'createdAt')),
      audits: canStockAudit
        ? toList(erp.stock_audits).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
        : [],
      quotes: canQuotes ? toList(erp.quotes).sort((a, b) => sortByIsoDesc(a, b, 'createdAt')) : [],
      serviceOrders,
      timeEntries,
      advances,
      commissions,
      cashMovements:
        canFinancial || canCashier
          ? toList(erp.cash_movements).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
          : [],
      cashSessions:
        canFinancial || canCashier
          ? toList(erp.cash_sessions).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
          : [],
      fiscalInvoices:
        canFiscal || canCashier || canFinancial
          ? toList(erp.fiscal_invoices).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
          : [],
      marketplaceConnections: canMarketplaces
        ? toList(erp.marketplace_connections).sort(sortByNameAsc)
        : [],
      marketplaceListings: canMarketplaces
        ? toList(erp.marketplace_listings).sort((a, b) => sortByIsoDesc(a, b, 'updatedAt'))
        : [],
      marketplaceOrders: canMarketplaces || canCashier
        ? toList(erp.marketplace_orders).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
        : [],
      marketplaceSyncLogs: canMarketplaces
        ? toList(erp.marketplace_sync_logs).sort((a, b) => sortByIsoDesc(a, b, 'createdAt')).slice(0, 120)
        : [],
      paymentTransactions:
        canCashier || canFinancial || actorHasPerm(actor, 'canSell') || actorHasPerm(actor, 'canManageSettings')
          ? toList(erp.payment_transactions).sort((a, b) => sortByIsoDesc(a, b, 'createdAt'))
          : [],
    });
  });

  app.get('/api/erp/version', requireAuth, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      revision: sqliteDb.getDataRevision(),
    });
  });

  app.post('/api/erp/commit', requireAuth, (req: AuthRequest, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Não autenticado.' });
      return;
    }

    const { ops } = req.body as {
      ops?: Array<{
        type: 'set' | 'update' | 'delete';
        collection: string;
        id: string;
        data?: Record<string, unknown>;
        merge?: boolean;
      }>;
    };

    if (!Array.isArray(ops) || ops.length === 0 || ops.length > 250) {
      res.status(400).json({ error: 'Lote de operações inválido.' });
      return;
    }

    const actor = req.user;
    const nowIso = new Date().toISOString();

    const modifiedProductIds: string[] = [];

    try {
      sqliteDb.withTransaction(() => {
        for (const op of ops) {
          if (
            !op ||
            typeof op.collection !== 'string' ||
            !isAllowedCollection(op.collection) ||
            typeof op.id !== 'string' ||
            !op.id.trim() ||
            op.id.length > 160 ||
            op.id.includes('/') ||
            op.id.includes('..') ||
            FORBIDDEN_KEYS.has(op.id)
          ) {
            throw new HttpRouteError(400, 'Operação de dados inválida.');
          }

          const colName: ErpCollectionName = op.collection;
          const existing = sqliteDb.getRecord(colName, op.id) || undefined;
          const payload = op.data && typeof op.data === 'object' ? op.data : {};

          if (!isWriteAllowed(actor, colName, op.type, existing, payload)) {
            throw new HttpRouteError(
              403,
              `Seu perfil não possui permissão para alterar "${colName}".`
            );
          }

          if (op.type === 'delete') {
            sqliteDb.deleteRecord(colName, op.id);
            continue;
          }

          const resolved = applySentinels(existing || {}, payload, nowIso);
          if (colName === 'products' && ('stockQty' in resolved || 'stockQty' in payload)) {
            modifiedProductIds.push(op.id);
          }
          if (op.type === 'update') {
            sqliteDb.upsertRecord(
              colName,
              op.id,
              existing ? { ...existing, ...resolved } : { ...resolved }
            );
          } else if (op.merge && existing) {
            sqliteDb.upsertRecord(colName, op.id, { ...existing, ...resolved });
          } else {
            sqliteDb.upsertRecord(colName, op.id, { ...resolved });
          }
        }
      });

      if (modifiedProductIds.length > 0) {
        void pushStockToChannels(sqliteDb, Array.from(new Set(modifiedProductIds))).catch(() => {
          // Outbound push logs errors in marketplace_sync_logs
        });
      }

      res.json({ ok: true });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Falha ao salvar alterações no banco de dados SQLite.' });
    }
  });

  // ---------- Backup Export, Separated Folders, Daily Policy, Migrations & Full Restore ----------
  app.get('/api/erp/backup/export', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para exportar backup do sistema.' });
      return;
    }
    const { payload } = sqliteDb.buildPortableJsonBackup();
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="voltstore-backup-${stamp}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  app.get('/api/erp/backups/overview', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para consultar backups e versões do banco.' });
      return;
    }
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      ephemeralStorage,
      ...sqliteDb.getBackupOverview(),
      migrations: sqliteDb.getMigrationHistory(),
    });
  });

  app.get('/api/erp/migrations', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para consultar o histórico de migrações.' });
      return;
    }
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      ...sqliteDb.getMigrationHistory(),
    });
  });

  app.put('/api/erp/backups/policy', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para alterar a política de backup diário.' });
      return;
    }
    const body = req.body as {
      dailyEnabled?: unknown;
      retentionDays?: unknown;
      hourLocal?: unknown;
    };

    const nextPartial: {
      dailyEnabled?: boolean;
      retentionDays?: number;
      hourLocal?: number;
    } = {};

    if (typeof body?.dailyEnabled === 'boolean') {
      nextPartial.dailyEnabled = body.dailyEnabled;
    }
    if (body?.retentionDays !== undefined) {
      const days = Number(body.retentionDays);
      if (!Number.isFinite(days) || days < 1 || days > 365) {
        res.status(400).json({ error: 'A retenção de backups diários deve ficar entre 1 e 365 dias.' });
        return;
      }
      nextPartial.retentionDays = Math.round(days);
    }
    if (body?.hourLocal !== undefined) {
      const hour = Number(body.hourLocal);
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) {
        res.status(400).json({ error: 'O horário diário deve estar entre 0h e 23h.' });
        return;
      }
      nextPartial.hourLocal = Math.round(hour);
    }

    const policy = sqliteDb.updateBackupPolicy(nextPartial);
    res.json({ ok: true, policy, ephemeralStorage, overview: sqliteDb.getBackupOverview() });
  });

  app.post('/api/erp/backups/run', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para executar backup no servidor.' });
      return;
    }
    const body = (req.body || {}) as {
      category?: string;
      notes?: string;
    };
    const rawCat = typeof body.category === 'string' ? body.category.trim() : 'manual';
    if (!isBackupCategory(rawCat)) {
      res.status(400).json({ error: 'Categoria de backup inválida. Use daily, manual ou pre-update.' });
      return;
    }
    const cleanNotes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim().slice(0, 200)
        : rawCat === 'pre-update'
          ? 'Snapshot manual pré-atualização'
          : rawCat === 'daily'
            ? 'Backup diário executado manualmente'
            : 'Backup manual executado pelo administrador';

    try {
      const snapshot =
        rawCat === 'daily'
          ? sqliteDb.runDailyBackupIfDue(true).snapshot ||
            sqliteDb.createBackupSnapshot('daily', cleanNotes)
          : sqliteDb.createBackupSnapshot(
              rawCat as BackupCategory,
              cleanNotes,
              rawCat === 'pre-update' ? 'pre-update' : undefined
            );

      res.json({
        ok: true,
        snapshot,
        ephemeralStorage,
        overview: sqliteDb.getBackupOverview(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao gerar backup no servidor.',
      });
    }
  });

  app.get('/api/erp/backups/download-live-db', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !req.user.isMaster) {
      res.status(403).json({
        error: 'Apenas o Administrador Master pode baixar a cópia completa do banco SQLite (.db).',
      });
      return;
    }
    try {
      const snapshot = sqliteDb.createBackupSnapshot(
        'pre-update',
        'Download de pacote completo pré-atualização (.db + .json)',
        'download'
      );
      const { filePath, downloadName } = sqliteDb.resolveBackupArtifact(
        snapshot.category,
        snapshot.folderName,
        'db'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.download(filePath, downloadName);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Não foi possível preparar o arquivo .db.',
      });
    }
  });

  app.get(
    '/api/erp/backups/download/:category/:folderName/:format',
    requireAuth,
    (req: AuthRequest, res) => {
      const { category, folderName, format } = req.params;
      if (format !== 'db' && format !== 'json') {
        res.status(400).json({ error: 'Formato inválido. Utilize db ou json.' });
        return;
      }
      if (format === 'db') {
        if (!req.user || !req.user.isMaster) {
          res.status(403).json({
            error: 'Apenas o Administrador Master pode baixar arquivos completos .db.',
          });
          return;
        }
      } else if (!req.user || !canManageBackupAndSeed(req.user)) {
        res.status(403).json({ error: 'Sem permissão para baixar arquivos de backup.' });
        return;
      }

      try {
        const { filePath, downloadName } = sqliteDb.resolveBackupArtifact(
          category,
          folderName,
          format
        );
        res.setHeader('Cache-Control', 'no-store');
        res.download(filePath, downloadName);
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Backup não encontrado.',
        });
      }
    }
  );

  app.post('/api/erp/backups/restore-folder', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !req.user.isMaster) {
      res.status(403).json({
        error: 'Apenas o Administrador Master pode restaurar o banco SQLite completo com logins e senhas.',
      });
      return;
    }
    const body = (req.body || {}) as { category?: string; folderName?: string };
    try {
      const { filePath } = sqliteDb.resolveBackupArtifact(
        String(body.category || ''),
        String(body.folderName || ''),
        'db'
      );
      const buffer = fs.readFileSync(filePath);
      const result = sqliteDb.restoreFromSqliteBuffer(
        buffer,
        `Snapshot automático antes de restaurar ${body.category}/${body.folderName}`
      );
      res.json({
        ok: true,
        ...result,
        ephemeralStorage,
        migrations: sqliteDb.getMigrationHistory(),
        overview: sqliteDb.getBackupOverview(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Falha ao restaurar snapshot SQLite.',
      });
    }
  });

  app.post(
    '/api/erp/backups/inspect-db',
    requireAuth,
    express.raw({
      type: ['application/octet-stream', 'application/x-sqlite3'],
      limit: '50mb',
    }),
    (req: AuthRequest, res) => {
      if (!req.user || !req.user.isMaster) {
        res.status(403).json({
          error: 'Apenas o Administrador Master pode inspecionar arquivos .db completos.',
        });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Envie o arquivo binário .db no corpo da requisição.' });
        return;
      }
      try {
        const info = sqliteDb.inspectSqliteBuffer(req.body);
        res.json({ ok: true, ...info });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Arquivo .db inválido.',
        });
      }
    }
  );

  app.post(
    '/api/erp/backups/restore-db',
    requireAuth,
    express.raw({
      type: ['application/octet-stream', 'application/x-sqlite3'],
      limit: '50mb',
    }),
    (req: AuthRequest, res) => {
      if (!req.user || !req.user.isMaster) {
        res.status(403).json({
          error: 'Apenas o Administrador Master pode restaurar um arquivo .db completo.',
        });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Envie o arquivo binário .db no corpo da requisição.' });
        return;
      }
      try {
        const result = sqliteDb.restoreFromSqliteBuffer(
          req.body,
          'Snapshot automático antes de importar arquivo .db externo'
        );
        res.json({
          ok: true,
          ...result,
          ephemeralStorage,
          migrations: sqliteDb.getMigrationHistory(),
          overview: sqliteDb.getBackupOverview(),
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Falha ao restaurar arquivo .db.',
        });
      }
    }
  );

  app.post(
    '/api/erp/backup/import',
    requireAuth,
    express.json({ limit: '15mb' }),
    (req: AuthRequest, res) => {
      if (!req.user || !canManageBackupAndSeed(req.user)) {
        res.status(403).json({ error: 'Sem permissão para importar backup do sistema.' });
        return;
      }

      const body = req.body as {
        mode?: 'merge' | 'replace';
        backup?: {
          format?: string;
          version?: number;
          collections?: Record<string, unknown>;
        };
      };

      const importMode = body?.mode === 'replace' ? 'replace' : 'merge';
      const backup = body?.backup;

      if (
        !backup ||
        backup.format !== 'voltstore-erp-backup' ||
        backup.version !== 1 ||
        !backup.collections ||
        typeof backup.collections !== 'object' ||
        Array.isArray(backup.collections)
      ) {
        res.status(400).json({
          error: 'Arquivo de backup inválido. Selecione um arquivo JSON exportado pelo VoltStore ERP.',
        });
        return;
      }

      const currentErp = sqliteDb.readAllCollections();
      const targetErp: ErpStoreData =
        importMode === 'replace' ? createInitialErpStore() : JSON.parse(JSON.stringify(currentErp));

      let totalDocs = 0;
      const restoredCounts: Record<string, number> = {};

      for (const colName of ALLOWED_COLLECTIONS) {
        const rawCol = backup.collections[colName];
        if (!rawCol || typeof rawCol !== 'object' || Array.isArray(rawCol)) {
          continue;
        }
        let colCount = 0;
        for (const [docId, docVal] of Object.entries(rawCol as Record<string, unknown>)) {
          if (
            !docId ||
            docId.length > 128 ||
            docId.includes('/') ||
            docId.includes('..') ||
            FORBIDDEN_KEYS.has(docId)
          ) {
            continue;
          }
          if (!docVal || typeof docVal !== 'object' || Array.isArray(docVal)) {
            continue;
          }
          totalDocs += 1;
          if (totalDocs > 5000) {
            res.status(400).json({
              error: 'O arquivo de backup excede o limite de 5.000 registros suportados por importação.',
            });
            return;
          }
          targetErp[colName][docId] = sanitizeBackupValue(docVal) as Record<string, unknown>;
          colCount += 1;
        }
        if (colCount > 0) {
          restoredCounts[colName] = colCount;
        }
      }

      if (totalDocs === 0) {
        res.status(400).json({ error: 'O arquivo de backup não contém registros válidos para restaurar.' });
        return;
      }

      if (!targetErp.staff_directory[MASTER_ADMIN_UID]) {
        targetErp.staff_directory[MASTER_ADMIN_UID] = { ...getMasterAdminProfile() };
      }
      if (!targetErp.store_settings.main) {
        targetErp.store_settings.main = currentErp.store_settings.main;
      }

      const { preUpdateFolder } = sqliteDb.restoreCollectionsAndSyncUsers(targetErp, importMode);

      res.json({
        ok: true,
        mode: importMode,
        totalDocs,
        restoredCounts,
        preUpdateFolder,
        ephemeralStorage,
        overview: sqliteDb.getBackupOverview(),
      });
    }
  );

  app.post('/api/erp/seed-demo', requireAuth, (req: AuthRequest, res) => {
    if (!req.user || !canManageBackupAndSeed(req.user)) {
      res.status(403).json({ error: 'Sem permissão para gerar dados de teste.' });
      return;
    }
    const result = seedDemoIntoServerStore(false);
    res.json({ ok: true, ...result });
  });

  // ---------- Gemini AI Interactive Manual & Support Route ----------
  app.post('/api/support/chat', requireAuth, async (req: AuthRequest, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'O suporte de IA não está disponível porque a chave GEMINI_API_KEY não está configurada em Settings > Secrets.',
      });
      return;
    }

    const { message, history, currentSection } = req.body as {
      message?: string;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      currentSection?: string;
    };

    const cleanMessage = typeof message === 'string' ? message.trim() : '';
    if (!cleanMessage || cleanMessage.length > 3000) {
      res.status(400).json({ error: 'Envie uma dúvida válida com até 3.000 caracteres.' });
      return;
    }

    const safeHistory = Array.isArray(history)
      ? history
          .slice(-16)
          .filter(
            (h) =>
              h &&
              (h.role === 'user' || h.role === 'model') &&
              typeof h.text === 'string' &&
              h.text.trim().length > 0
          )
          .map((h) => ({
            role: h.role,
            parts: [{ text: h.text.slice(0, 4000) }],
          }))
      : [];

    const actor = req.user;
    const systemInstruction = buildVoltStoreManualInstruction({
      currentSection: typeof currentSection === 'string' ? currentSection : 'dashboard',
      userRole: actor?.role,
      authMode: 'operator',
      permissions: actor?.permissions,
      userName: actor?.name,
    });

    try {
      const ai = getGeminiClient(apiKey);
      const contents = [
        ...safeHistory,
        { role: 'user' as const, parts: [{ text: cleanMessage }] },
      ];

      const callModel = () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

      let response;
      const retryDelays = [600, 1400];
      for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        try {
          response = await callModel();
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient =
            msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('fetch failed');
          if (!isTransient || attempt === retryDelays.length) throw err;
          await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
      }

      const reply = (response?.text || '').trim();
      if (!reply) {
        res.status(502).json({
          error: 'O manual de IA não retornou resposta. Tente reformular sua pergunta.',
        });
        return;
      }

      res.json({ ok: true, reply });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      if (
        errMsg.includes('API_KEY_INVALID') ||
        errMsg.includes('PERMISSION_DENIED') ||
        errMsg.includes('401') ||
        errMsg.includes('403')
      ) {
        res.status(401).json({
          error: 'Chave GEMINI_API_KEY inválida ou sem autorização. Verifique em Settings > Secrets.',
        });
        return;
      }
      if (errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('429')) {
        res.status(429).json({
          error:
            'Limite temporário de solicitações da IA atingido. Aguarde alguns segundos e tente novamente.',
        });
        return;
      }
      if (errMsg.includes('503') || errMsg.includes('UNAVAILABLE')) {
        res.status(503).json({
          error:
            'O serviço de IA está com alta demanda temporária. Aguarde alguns segundos e clique em "Tentar novamente".',
        });
        return;
      }
      console.error('Support AI error:', errMsg);
      res.status(502).json({
        error: 'Não foi possível consultar o manual de IA no momento. Tente novamente.',
      });
    }
  });

  // ---------- Fiscal & NF-e Routes ----------
  app.post('/api/fiscal/parse-pfx', requireAuth, (req: AuthRequest, res) => {
    try {
      const { pfxBase64, password } = req.body as { pfxBase64?: string; password?: string };
      if (!pfxBase64 || typeof pfxBase64 !== 'string' || pfxBase64.length > 4_000_000) {
        res.status(400).json({ error: 'Arquivo .pfx inválido ou excede o limite permitido.' });
        return;
      }
      if (typeof password !== 'string' || !password.length) {
        res.status(400).json({ error: 'Informe a senha do certificado A1.' });
        return;
      }
      const parsed = parsePfxBuffer(pfxBase64, password);
      res.json({ ok: true, metadata: parsed.metadata });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Falha ao ler certificado .pfx';
      res.status(400).json({
        error:
          msg.includes('MAC') || msg.includes('password')
            ? 'Senha incorreta ou arquivo .pfx corrompido.'
            : msg,
      });
    }
  });

  app.post('/api/fiscal/sign-xml', requireAuth, (req: AuthRequest, res) => {
    try {
      const body = req.body as {
        docType: 'NFE' | 'NFSE' | 'NFE_GERAL';
        number: string;
        series: string;
        accessKey: string;
        environment?: 'homologacao' | 'producao';
        naturezaOperacao?: string;
        freightMode?: '0' | '1' | '9';
        paymentLabel?: string;
        store: {
          name?: string;
          cnpj?: string;
          ie?: string;
          im?: string;
          taxRegime?: string;
          address?: string;
          city?: string;
          state?: string;
          zipCode?: string;
          phone?: string;
        };
        client: {
          name: string;
          document?: string;
          address?: string;
          city?: string;
          state?: string;
          zipCode?: string;
          phone?: string;
        };
        items: Array<{
          code?: string;
          name: string;
          ncm?: string;
          csosn?: string;
          cfop?: string;
          unit?: string;
          qty: number;
          unitPrice: number;
          total: number;
        }>;
        totalValue: number;
        notes?: string;
        pfxBase64?: string;
        password?: string;
        certSubjectCN?: string;
      };

      if (!body || !body.client?.name || !Array.isArray(body.items) || !body.items.length) {
        res.status(400).json({
          error: 'Dados insuficientes para gerar e assinar o documento fiscal.',
        });
        return;
      }

      const rawXml = buildNfeXml(body);
      const digest = crypto.createHash('sha256').update(rawXml, 'utf8').digest('base64');
      let signatureBase64 = '';
      let x509Cert = '';
      let signedWithCertCN = body.certSubjectCN || (body.environment === 'producao' ? 'Assinatura A1' : 'Homologação Local');

      if (body.pfxBase64 && body.password) {
        const parsed = parsePfxBuffer(body.pfxBase64, body.password);
        const md = forge.md.sha256.create();
        md.update(rawXml, 'utf8');
        const sigBytes = (parsed.privateKey as forge.pki.rsa.PrivateKey).sign(md);
        signatureBase64 = forge.util.encode64(sigBytes);
        const pem = forge.pki.certificateToPem(parsed.cert);
        x509Cert = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
        signedWithCertCN = parsed.metadata.subjectCN;
      } else {
        signatureBase64 = crypto
          .createHash('sha256')
          .update(`${body.accessKey}:${digest}:${body.environment === 'producao' ? 'PRODUCAO' : 'HOMOLOGACAO'}`)
          .digest('base64');
      }

      const nfNumber = (body.number || '').replace(/\D/g, '') || '1';
      const signatureBlock = `
  <Signature xmlns="http://www.w3.org/2000/09/xmldsig#">
    <SignedInfo>
      <CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>
      <SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>
      <Reference URI="#${body.docType === 'NFSE' ? 'NFSe' + nfNumber : 'NFe' + body.accessKey}">
        <DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
        <DigestValue>${digest}</DigestValue>
      </Reference>
    </SignedInfo>
    <SignatureValue>${signatureBase64}</SignatureValue>${
      x509Cert
        ? `\n    <KeyInfo><X509Data><X509Certificate>${x509Cert}</X509Certificate></X509Data></KeyInfo>`
        : ''
    }
  </Signature>`;

      const closingTag = body.docType === 'NFSE' ? '</CompNfse>' : '</NFe>';
      const signedXml = rawXml.replace(closingTag, `${signatureBlock}\n${closingTag}`);

      res.json({ ok: true, signedXml, signedWithCertCN });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro ao assinar XML';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/fiscal/parse-nfe-xml', requireAuth, (req: AuthRequest, res) => {
    try {
      const { xmlContent } = req.body as { xmlContent?: string };
      if (!xmlContent || typeof xmlContent !== 'string' || xmlContent.length > 3_000_000) {
        res.status(400).json({ error: 'Conteúdo XML inválido ou muito grande.' });
        return;
      }
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        parseTagValue: false,
      });
      const parsed = parser.parse(xmlContent);
      const nfe = parsed?.nfeProc?.NFe || parsed?.NFe;
      const infNFe = nfe?.infNFe;
      if (!infNFe) {
        res.status(400).json({
          error: 'XML não corresponde a uma NF-e padrão (infNFe não encontrado).',
        });
        return;
      }

      const rawId = String(infNFe['@_Id'] || '').replace(/^NFe/, '');
      const nfeNumber = String(infNFe.ide?.nNF || '');
      const emit = infNFe.emit || {};
      const ender = emit.enderEmit || {};
      const supplier = {
        cnpj: String(emit.CNPJ || emit.CPF || ''),
        name: String(emit.xNome || 'Fornecedor XML'),
        tradeName: String(emit.xFant || emit.xNome || ''),
        phone: String(ender.fone || ''),
        address: [ender.xLgr, ender.nro, ender.xBairro, ender.xMun, ender.UF]
          .filter(Boolean)
          .join(', '),
      };

      const detList = Array.isArray(infNFe.det) ? infNFe.det : infNFe.det ? [infNFe.det] : [];
      const items = detList.map((d: Record<string, Record<string, unknown>>, index: number) => {
        const p = d.prod || {};
        const qty = Number(p.qCom || 1) || 1;
        const unitCost = Number(p.vUnCom || 0) || 0;
        const totalCost = Number(p.vProd || qty * unitCost) || 0;
        return {
          code: String(p.cProd || `XML-${index + 1}`),
          ean: String(p.cEAN && p.cEAN !== 'SEM GTIN' ? p.cEAN : ''),
          name: String(p.xProd || 'Produto sem descrição'),
          ncm: String(p.NCM || ''),
          unit: String(p.uCom || 'UN'),
          qty,
          unitCost,
          totalCost,
        };
      });

      const totalValue =
        Number(infNFe.total?.ICMSTot?.vNF || 0) ||
        items.reduce((acc: number, i: { totalCost: number }) => acc + i.totalCost, 0);

      res.json({
        ok: true,
        nfeKey: rawId || `XML-${nfeNumber || Date.now()}`,
        nfeNumber: nfeNumber || 'S/N',
        supplier,
        items,
        totalValue,
      });
    } catch {
      res.status(400).json({ error: 'Não foi possível interpretar o arquivo XML enviado.' });
    }
  });

  app.post(
    '/api/fiscal/parse-invoice-media',
    requireAuth,
    express.json({ limit: '15mb' }),
    async (req: AuthRequest, res) => {
      const actor = req.user;
      if (
        !actor ||
        (!actor.isMaster &&
          actor.role !== 'admin' &&
          !actorHasPerm(actor, 'canManageStock') &&
          !actorHasPerm(actor, 'canEmitFiscal') &&
          !actorHasPerm(actor, 'canAccessFinancial'))
      ) {
        res.status(403).json({
          error: 'Sem permissão para importar notas fiscais por foto ou PDF.',
        });
        return;
      }

      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(503).json({
          error:
            'A leitura inteligente por foto/PDF exige a chave GEMINI_API_KEY configurada em Settings > Secrets.',
        });
        return;
      }

      try {
        const { fileDataUrl, mimeType, fileName } = req.body as {
          fileDataUrl?: string;
          mimeType?: string;
          fileName?: string;
        };

        if (!fileDataUrl || typeof fileDataUrl !== 'string') {
          res.status(400).json({ error: 'Envie uma foto ou arquivo PDF válido da nota fiscal.' });
          return;
        }

        const dataUrlMatch = fileDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
        const rawMime = (dataUrlMatch?.[1] || mimeType || '').toLowerCase().trim();
        const base64Data = (dataUrlMatch?.[2] || fileDataUrl).replace(/\s+/g, '');

        if (!base64Data || base64Data.length > 13_500_000) {
          res.status(400).json({
            error: 'Arquivo muito grande. Envie uma foto ou PDF com até 9 MB.',
          });
          return;
        }

        const allowedImageMimes = new Set([
          'image/jpeg',
          'image/jpg',
          'image/png',
          'image/webp',
          'image/heic',
          'image/heif',
        ]);
        const isPdf = rawMime === 'application/pdf';
        const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

        if (!isPdf && !allowedImageMimes.has(normalizedMime)) {
          res.status(400).json({
            error: 'Formato não suportado. Utilize foto (JPG, PNG, WebP) ou arquivo PDF.',
          });
          return;
        }

        const ai = getGeminiClient(apiKey);
        const mediaBlock = isPdf
          ? ({
              type: 'document' as const,
              mime_type: 'application/pdf',
              data: base64Data,
            })
          : ({
              type: 'image' as const,
              mime_type: normalizedMime,
              data: base64Data,
            });

        const promptText = `Analise este documento fiscal brasileiro (DANFE, NF-e, NFC-e, cupom fiscal ou nota de fornecedor${
          fileName ? ` - arquivo "${fileName.slice(0, 80)}"` : ''
        }) e extraia os dados estruturados exatamente como aparecem no documento.
Regras importantes:
1. Converta valores numéricos brasileiros (vírgula decimal) para números decimais padrão.
2. Para cada produto/serviço listado na nota, extraia código do item (cProd/código), código de barras EAN/GTIN (se houver), descrição completa, NCM (8 dígitos se houver), unidade comercial (UN, PC, M, CX, KG, etc.), quantidade, valor unitário e valor total do item.
3. Extraia os dados do EMITENTE / FORNECEDOR (razão social, nome fantasia, CNPJ apenas dígitos ou formatado, telefone e endereço resumido). Não confunda o emitente com o destinatário.
4. Extraia o número da nota (nNF), a chave de acesso de 44 dígitos (se visível, somente números), a data de emissão (YYYY-MM-DD se identificável) e o valor total da nota.
5. Se algum campo não estiver visível ou legível, retorne string vazia "" ou 0, sem inventar itens inexistentes.`;

        const extractionSchema = {
          type: 'object',
          properties: {
            readable: {
              type: 'boolean',
              description: 'true se o documento contém dados legíveis de nota fiscal ou recibo de compra',
            },
            unreadableReason: {
              type: 'string',
              description: 'Motivo caso readable seja false',
            },
            nfeNumber: { type: 'string' },
            nfeKey: { type: 'string' },
            issueDate: { type: 'string' },
            totalValue: { type: 'number' },
            supplier: {
              type: 'object',
              properties: {
                cnpj: { type: 'string' },
                name: { type: 'string' },
                tradeName: { type: 'string' },
                phone: { type: 'string' },
                address: { type: 'string' },
              },
              required: ['cnpj', 'name', 'tradeName', 'phone', 'address'],
            },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  code: { type: 'string' },
                  ean: { type: 'string' },
                  name: { type: 'string' },
                  ncm: { type: 'string' },
                  unit: { type: 'string' },
                  qty: { type: 'number' },
                  unitCost: { type: 'number' },
                  totalCost: { type: 'number' },
                },
                required: ['code', 'ean', 'name', 'ncm', 'unit', 'qty', 'unitCost', 'totalCost'],
              },
            },
          },
          required: ['readable', 'nfeNumber', 'nfeKey', 'issueDate', 'totalValue', 'supplier', 'items'],
        };

        const callInteraction = () =>
          ai.interactions.create({
            model: 'gemini-4-hydrogen',
            input: [mediaBlock, { type: 'text', text: promptText }],
            system_instruction:
              'Você é um especialista contábil e fiscal brasileiro em leitura de DANFE, NF-e, NFC-e e notas de fornecedores. Extraia dados com precisão numérica e ortográfica sem inventar registros.',
            generation_config: { thinking_level: 'low' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: extractionSchema,
            },
          });

        let interaction;
        const retryDelays = [700, 1500];
        for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
          try {
            interaction = await callInteraction();
            break;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const isTransient =
              msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('fetch failed');
            if (!isTransient || attempt === retryDelays.length) throw err;
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
          }
        }

        const rawOutput = (interaction?.output_text || '').trim();
        if (!rawOutput) {
          res.status(502).json({
            error: 'Não foi possível extrair os dados desta imagem/PDF. Tente uma imagem mais nítida.',
          });
          return;
        }

        const parsed = JSON.parse(rawOutput) as {
          readable?: boolean;
          unreadableReason?: string;
          nfeNumber?: string;
          nfeKey?: string;
          issueDate?: string;
          totalValue?: number;
          supplier?: {
            cnpj?: string;
            name?: string;
            tradeName?: string;
            phone?: string;
            address?: string;
          };
          items?: Array<{
            code?: string;
            ean?: string;
            name?: string;
            ncm?: string;
            unit?: string;
            qty?: number;
            unitCost?: number;
            totalCost?: number;
          }>;
        };

        if (parsed.readable === false && (!parsed.items || parsed.items.length === 0)) {
          res.status(400).json({
            error:
              parsed.unreadableReason ||
              'A foto ou PDF enviado não está legível como nota fiscal. Tente aproximar e enquadrar melhor.',
          });
          return;
        }

        const normalizedItems = (Array.isArray(parsed.items) ? parsed.items : [])
          .filter((it) => String(it?.name || '').trim().length > 0)
          .map((it, idx) => {
            const qty = Math.max(0.01, Number(it.qty) || 1);
            const rawUnit = Math.max(0, Number(it.unitCost) || 0);
            const rawTotal = Math.max(0, Number(it.totalCost) || 0);
            const unitCost = rawUnit > 0 ? rawUnit : rawTotal > 0 ? Number((rawTotal / qty).toFixed(4)) : 0;
            const totalCost = rawTotal > 0 ? rawTotal : Number((qty * unitCost).toFixed(2));
            return {
              code: String(it.code || `NF-${idx + 1}`).trim(),
              ean: String(it.ean || '').replace(/\D/g, ''),
              name: String(it.name || '').trim(),
              ncm: String(it.ncm || '').replace(/\D/g, '').slice(0, 8),
              unit: String(it.unit || 'UN').trim().toUpperCase().slice(0, 6) || 'UN',
              qty,
              unitCost,
              totalCost,
            };
          });

        if (!normalizedItems.length) {
          res.status(400).json({
            error:
              'Nenhum item de produto foi identificado na nota fiscal. Tente outra foto mais focada na tabela de produtos ou envie o PDF original.',
          });
          return;
        }

        const cleanKey = String(parsed.nfeKey || '').replace(/\D/g, '');
        const cleanNumber = String(parsed.nfeNumber || '').trim() || 'S/N';
        const rawCnpjDigits = String(parsed.supplier?.cnpj || '').replace(/\D/g, '');
        const formattedCnpj =
          rawCnpjDigits.length === 14
            ? `${rawCnpjDigits.slice(0, 2)}.${rawCnpjDigits.slice(2, 5)}.${rawCnpjDigits.slice(5, 8)}/${rawCnpjDigits.slice(8, 12)}-${rawCnpjDigits.slice(12, 14)}`
            : String(parsed.supplier?.cnpj || '').trim();

        const computedTotal =
          Math.max(0, Number(parsed.totalValue) || 0) ||
          Number(normalizedItems.reduce((acc, it) => acc + it.totalCost, 0).toFixed(2));

        res.json({
          ok: true,
          sourceType: isPdf ? 'pdf' : 'foto',
          nfeKey: cleanKey || `${isPdf ? 'PDF' : 'FOTO'}-${cleanNumber}-${Date.now()}`,
          nfeNumber: cleanNumber,
          issueDate: String(parsed.issueDate || '').trim(),
          supplier: {
            cnpj: formattedCnpj,
            name: String(parsed.supplier?.name || parsed.supplier?.tradeName || 'Fornecedor da Nota').trim(),
            tradeName: String(parsed.supplier?.tradeName || parsed.supplier?.name || '').trim(),
            phone: String(parsed.supplier?.phone || '').trim(),
            address: String(parsed.supplier?.address || '').trim(),
          },
          items: normalizedItems,
          totalValue: computedTotal,
        });
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        if (
          errMsg.includes('API_KEY_INVALID') ||
          errMsg.includes('PERMISSION_DENIED') ||
          errMsg.includes('401') ||
          errMsg.includes('403')
        ) {
          res.status(401).json({
            error: 'Chave GEMINI_API_KEY inválida ou sem autorização. Verifique em Settings > Secrets.',
          });
          return;
        }
        if (errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('429')) {
          res.status(429).json({
            error: 'Limite temporário de solicitações da IA atingido. Aguarde alguns segundos e tente novamente.',
          });
          return;
        }
        if (errMsg.includes('503') || errMsg.includes('UNAVAILABLE')) {
          res.status(503).json({
            error: 'Serviço de leitura temporariamente indisponível. Tente novamente em instantes.',
          });
          return;
        }
        console.error('Invoice media parse error:', errMsg);
        res.status(502).json({
          error: 'Não foi possível ler os dados da nota fiscal enviada. Tente novamente.',
        });
      }
    }
  );

  app.options('/api/*', (_req, res) => {
    res.sendStatus(204);
  });

  app.all('/api/auth/status', (_req, res) => {
    res.set('Allow', 'GET, HEAD, OPTIONS').status(405).json({
      error: 'Método não permitido. Utilize GET em /api/auth/status.',
    });
  });

  app.all('/api/auth/setup-master', (_req, res) => {
    res.set('Allow', 'POST, OPTIONS').status(405).json({
      error: 'Método não permitido. Utilize POST em /api/auth/setup-master.',
    });
  });

  // ---------- Marketplace Integrations (Mercado Livre, Shopify, Shopee, TikTok Shop) ----------
  const canOperateMarketplaces = (actor?: AuthenticatedActor) =>
    Boolean(
      actor &&
        (actor.isMaster ||
          actor.role === 'admin' ||
          actorHasPerm(actor, 'canManageStock') ||
          actorHasPerm(actor, 'canAccessFinancial') ||
          actorHasPerm(actor, 'canManageSettings'))
    );

  app.get('/api/marketplaces/config', requireAuth, (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para visualizar integrações de marketplaces.' });
      return;
    }
    const channels = VALID_MARKETPLACE_CHANNELS.map((ch) => {
      const envCfg = getChannelEnvConfig(ch);
      const tokenRow = sqliteDb.getMarketplaceToken(ch);
      const conn = sqliteDb.getRecord('marketplace_connections', ch);
      return {
        ...envCfg,
        callbackUrl: getRedirectUri(envCfg.callbackPath),
        webhookUrl: getRedirectUri(envCfg.webhookPath),
        oauthConnected: Boolean(tokenRow?.accessToken),
        shopName: String(conn?.shopName || tokenRow?.shopDomain || ''),
        shopDomain: String(tokenRow?.shopDomain || conn?.shopDomain || ''),
        sellerId: String(tokenRow?.sellerId || tokenRow?.shopId || ''),
        tokenUpdatedAt: tokenRow?.updatedAt || '',
      };
    });
    res.set('Cache-Control', 'no-store').json({ ok: true, channels });
  });

  app.get('/api/marketplaces/:channel/oauth/url', requireAuth, (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para conectar marketplaces.' });
      return;
    }
    const channel = String(req.params.channel || '').trim();
    if (!isValidMarketplaceChannel(channel)) {
      res.status(400).json({ error: 'Canal de marketplace inválido.' });
      return;
    }
    const shopDomainRaw = typeof req.query.shopDomain === 'string' ? req.query.shopDomain : '';
    const shopDomain = channel === 'shopify' ? validateShopifyDomain(shopDomainRaw) || undefined : undefined;
    if (channel === 'shopify' && !shopDomain) {
      res.status(400).json({ error: 'Informe o domínio válido da loja Shopify (ex: minhaloja.myshopify.com).' });
      return;
    }

    try {
      const { state, nonce } = createOAuthState(channel, shopDomain);
      const url = buildProviderAuthorizeUrl({ channel, state, shopDomain });
      res.cookie(STATE_COOKIE_NAME, nonce, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/auth/callback',
        maxAge: 10 * 60 * 1000,
      });
      res.json({ ok: true, url });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Credenciais OAuth não configuradas.',
      });
    }
  });

  app.get(['/auth/callback/:channel', '/auth/callback/:channel/'], async (req, res) => {
    const channel = String(req.params.channel || '').trim();
    if (!isValidMarketplaceChannel(channel)) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, channel, 'Canal inválido.'));
      return;
    }

    const errorParam = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code =
      typeof req.query['code'] === 'string'
        ? req.query['code']
        : typeof req.query['auth_code'] === 'string'
          ? req.query['auth_code']
          : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const shopParam = typeof req.query['shop'] === 'string' ? req.query['shop'] : undefined;
    const shopIdParam = typeof req.query['shop_id'] === 'string' ? req.query['shop_id'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
    });

    const stateEntry = consumeOAuthState(state, stateNonce, channel);
    if (errorParam || !code || !stateEntry) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            channel,
            errorParam || 'Estado OAuth expirado ou inválido. Tente conectar novamente.'
          )
        );
      return;
    }

    try {
      const tokenResult = await exchangeOAuthCodeForToken({
        channel,
        code,
        shopDomain: shopParam || stateEntry.shopDomain,
        shopId: shopIdParam,
      });

      const nowIso = new Date().toISOString();
      sqliteDb.saveMarketplaceToken({
        channel,
        accessToken: tokenResult.accessToken,
        refreshToken: tokenResult.refreshToken,
        shopId: tokenResult.shopId,
        shopDomain: tokenResult.shopDomain,
        sellerId: tokenResult.sellerId,
        expiresAt: tokenResult.expiresAt,
        extra: tokenResult.extra,
      });

      const existingConn = sqliteDb.getRecord('marketplace_connections', channel) || {};
      sqliteDb.upsertRecord('marketplace_connections', channel, {
        ...existingConn,
        id: channel,
        channel,
        channelLabel: CHANNEL_DISPLAY_NAMES[channel],
        status: 'conectado',
        mode: 'oauth',
        shopName: tokenResult.shopName || existingConn.shopName || CHANNEL_DISPLAY_NAMES[channel],
        shopDomain: tokenResult.shopDomain || existingConn.shopDomain || '',
        sellerId: tokenResult.sellerId || tokenResult.shopId || '',
        autoDeductStock: existingConn.autoDeductStock !== false,
        autoPostAccounting: existingConn.autoPostAccounting !== false,
        autoPushStock: existingConn.autoPushStock !== false,
        lastSyncAt: nowIso,
        updatedAt: nowIso,
      });

      res.type('html').send(renderOAuthCallbackHtml(true, channel));
    } catch (err) {
      console.error(`Marketplace OAuth callback error (${channel}):`, err);
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            channel,
            err instanceof Error ? err.message : 'Falha na troca de token OAuth.'
          )
        );
    }
  });

  app.post('/api/marketplaces/:channel/disconnect', requireAuth, (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para desconectar marketplaces.' });
      return;
    }
    const channel = String(req.params.channel || '').trim();
    if (!isValidMarketplaceChannel(channel)) {
      res.status(400).json({ error: 'Canal inválido.' });
      return;
    }
    sqliteDb.deleteMarketplaceToken(channel);
    const existingConn = sqliteDb.getRecord('marketplace_connections', channel) || {};
    sqliteDb.upsertRecord('marketplace_connections', channel, {
      ...existingConn,
      id: channel,
      channel,
      channelLabel: CHANNEL_DISPLAY_NAMES[channel],
      status: 'desconectado',
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.post('/api/marketplaces/:channel/sync-orders', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para sincronizar pedidos.' });
      return;
    }
    const channel = String(req.params.channel || '').trim();
    if (!isValidMarketplaceChannel(channel)) {
      res.status(400).json({ error: 'Canal inválido.' });
      return;
    }

    const tokenEntry = sqliteDb.getMarketplaceToken(channel);
    if (!tokenEntry?.accessToken) {
      res.status(400).json({
        error: `Conecte a loja ${CHANNEL_DISPLAY_NAMES[channel]} via OAuth antes de puxar pedidos da API.`,
      });
      return;
    }

    try {
      const importedIds: string[] = [];
      const affectedProducts = new Set<string>();

      if (channel === 'mercadolivre' && tokenEntry.sellerId) {
        const searchResp = await fetch(
          `https://api.mercadolibre.com/orders/search?seller=${encodeURIComponent(tokenEntry.sellerId)}&sort=date_desc&limit=20`,
          { headers: { Authorization: `Bearer ${tokenEntry.accessToken}` } }
        );
        if (!searchResp.ok) {
          throw new Error(`Mercado Livre retornou status ${searchResp.status}.`);
        }
        const data = (await searchResp.json()) as { results?: Array<Record<string, unknown>> };
        for (const o of data.results || []) {
          const orderItems = Array.isArray(o.order_items)
            ? (o.order_items as Array<Record<string, unknown>>)
            : [];
          const totalAmount = Number(o.total_amount || 0);
          const fees = orderItems.reduce((acc, it) => acc + (Number(it.sale_fee || 0) || 0), 0);
          const buyer = (o.buyer || {}) as Record<string, unknown>;
          const shipping = (o.shipping || {}) as Record<string, unknown>;
          const normalized: NormalizedMarketplaceOrderInput = {
            channel: 'mercadolivre',
            externalOrderId: String(o.id || ''),
            orderNumber: String(o.id || ''),
            buyerName: String(buyer.nickname || buyer.first_name || 'Comprador ML'),
            status: String(o.status || '') === 'cancelled' ? 'cancelado' : 'pago',
            orderDate: String(o.date_created || new Date().toISOString()).slice(0, 10),
            grossAmount: totalAmount,
            buyerShippingAmount: Number(shipping.cost || 0),
            marketplaceFeeAmount: fees,
            paymentProcessingFee: 0,
            sellerShippingCost: 0,
            subsidyOrDiscount: 0,
            taxWithheld: 0,
            items: orderItems.map((it) => {
              const itemObj = (it.item || {}) as Record<string, unknown>;
              return {
                externalProductId: String(itemObj.id || ''),
                externalSku: String(itemObj.seller_sku || itemObj.id || ''),
                title: String(itemObj.title || 'Item ML'),
                qty: Number(it.quantity || 1) || 1,
                unitPrice: Number(it.unit_price || 0) || 0,
              };
            }),
            source: 'api_sync',
          };
          if (normalized.externalOrderId) {
            const result = ingestMarketplaceOrder(sqliteDb, normalized, req.user?.uid);
            importedIds.push(result.orderId);
            result.affectedProductIds.forEach((pid) => affectedProducts.add(pid));
          }
        }
      } else if (channel === 'shopify' && tokenEntry.shopDomain) {
        const ordersResp = await fetch(
          `https://${tokenEntry.shopDomain}/admin/api/2025-01/orders.json?status=any&limit=20`,
          { headers: { 'X-Shopify-Access-Token': tokenEntry.accessToken } }
        );
        if (!ordersResp.ok) {
          throw new Error(`Shopify retornou status ${ordersResp.status}.`);
        }
        const data = (await ordersResp.json()) as { orders?: Array<Record<string, unknown>> };
        for (const o of data.orders || []) {
          const parsed = parseWebhookOrderPayload('shopify', o);
          if (parsed) {
            parsed.source = 'api_sync';
            const result = ingestMarketplaceOrder(sqliteDb, parsed, req.user?.uid);
            importedIds.push(result.orderId);
            result.affectedProductIds.forEach((pid) => affectedProducts.add(pid));
          }
        }
      } else {
        // Shopee & TikTok Shop signed order search
        res.json({
          ok: true,
          importedCount: 0,
          message: `Conexão ${CHANNEL_DISPLAY_NAMES[channel]} ativa. Pedidos em tempo real são recebidos automaticamente via Webhook (${getRedirectUri(`/api/webhooks/${channel}`)}).`,
        });
        return;
      }

      if (affectedProducts.size > 0) {
        await pushStockToChannels(sqliteDb, Array.from(affectedProducts), channel);
      }

      const existingConn = sqliteDb.getRecord('marketplace_connections', channel) || {};
      sqliteDb.upsertRecord('marketplace_connections', channel, {
        ...existingConn,
        id: channel,
        channel,
        channelLabel: CHANNEL_DISPLAY_NAMES[channel],
        lastSyncAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      res.json({ ok: true, importedCount: importedIds.length });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erro ao sincronizar pedidos da API.',
      });
    }
  });

  app.post('/api/marketplaces/stock/push', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para sincronizar estoque com canais.' });
      return;
    }
    const { productIds } = (req.body || {}) as { productIds?: string[] };
    const targetIds =
      Array.isArray(productIds) && productIds.length > 0
        ? productIds.map((id) => String(id))
        : Array.from(
            new Set(
              sqliteDb
                .listRecords('marketplace_listings')
                .map((l) => String(l.data.productId || ''))
                .filter(Boolean)
            )
          );

    const result = await pushStockToChannels(sqliteDb, targetIds);
    res.json({ ok: true, ...result });
  });

  app.post('/api/marketplaces/orders/ingest', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para importar vendas de marketplace.' });
      return;
    }
    const body = req.body as Partial<NormalizedMarketplaceOrderInput>;
    if (!body || !body.channel || !isValidMarketplaceChannel(body.channel)) {
      res.status(400).json({ error: 'Canal de marketplace inválido.' });
      return;
    }
    if (!body.externalOrderId || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Informe o número do pedido e ao menos 1 item.' });
      return;
    }

    const normalized: NormalizedMarketplaceOrderInput = {
      channel: body.channel,
      externalOrderId: String(body.externalOrderId).trim(),
      orderNumber: String(body.orderNumber || body.externalOrderId).trim(),
      buyerName: String(body.buyerName || 'Cliente Marketplace').trim(),
      buyerDocument: String(body.buyerDocument || '').trim(),
      status: body.status || 'pago',
      orderDate: String(body.orderDate || new Date().toISOString().slice(0, 10)),
      grossAmount: Number(body.grossAmount || 0),
      buyerShippingAmount: Number(body.buyerShippingAmount || 0),
      marketplaceFeeAmount: Number(body.marketplaceFeeAmount || 0),
      paymentProcessingFee: Number(body.paymentProcessingFee || 0),
      sellerShippingCost: Number(body.sellerShippingCost || 0),
      subsidyOrDiscount: Number(body.subsidyOrDiscount || 0),
      taxWithheld: Number(body.taxWithheld || 0),
      payoutStatus: body.payoutStatus,
      items: body.items.map((it) => ({
        externalProductId: String(it.externalProductId || '').trim(),
        externalSku: String(it.externalSku || '').trim(),
        title: String(it.title || 'Produto').trim(),
        qty: Math.max(1, Number(it.qty) || 1),
        unitPrice: Number(it.unitPrice || 0),
      })),
      source: body.source === 'webhook_test' ? 'webhook_test' : 'manual_import',
    };

    const result = ingestMarketplaceOrder(sqliteDb, normalized, req.user?.uid);
    let pushSummary = { pushed: 0, remoteApiSynced: 0, errors: [] as string[] };
    if (result.affectedProductIds.length > 0) {
      pushSummary = await pushStockToChannels(sqliteDb, result.affectedProductIds, normalized.channel);
    }

    res.json({ ok: true, ...result, pushSummary });
  });

  app.post('/api/marketplaces/orders/:id/reconcile', requireAuth, (req: AuthRequest, res) => {
    if (!canOperateMarketplaces(req.user)) {
      res.status(403).json({ error: 'Sem permissão para conciliar repasses de marketplace.' });
      return;
    }
    const orderId = String(req.params.id || '').trim();
    const existing = sqliteDb.getRecord('marketplace_orders', orderId);
    if (!existing) {
      res.status(404).json({ error: 'Pedido de marketplace não encontrado.' });
      return;
    }
    const nextStatus =
      (req.body as { payoutStatus?: string })?.payoutStatus === 'liberado' ? 'liberado' : 'conciliado';
    sqliteDb.upsertRecord('marketplace_orders', orderId, {
      ...existing,
      payoutStatus: nextStatus,
      reconciledByUid: req.user?.uid || '',
      reconciledAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // Public Signed Webhook Receiver for Real-Time Marketplace Events
  app.post(
    '/api/webhooks/:channel',
    express.raw({ type: '*/*', limit: '2mb' }),
    async (req, res) => {
      const channel = String(req.params.channel || '').trim();
      if (!isValidMarketplaceChannel(channel)) {
        res.status(404).json({ error: 'Canal de webhook desconhecido.' });
        return;
      }
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');

      const sigCheck = verifyWebhookSignature({
        channel,
        rawBody,
        headers: req.headers,
        fullUrl: getRedirectUri(req.originalUrl),
      });

      if (!sigCheck.valid) {
        res.status(401).json({ error: sigCheck.reason || 'Assinatura do webhook inválida.' });
        return;
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'JSON do webhook inválido.' });
        return;
      }

      // Mercado Livre sends resource notifications like { topic: 'orders_v2', resource: '/orders/12345' }
      if (channel === 'mercadolivre' && typeof payload.resource === 'string' && !payload.items) {
        const tokenEntry = sqliteDb.getMarketplaceToken('mercadolivre');
        const orderMatch = payload.resource.match(/\/orders\/(\d+)/);
        if (orderMatch && tokenEntry?.accessToken) {
          try {
            const ordResp = await fetch(`https://api.mercadolibre.com/orders/${orderMatch[1]}`, {
              headers: { Authorization: `Bearer ${tokenEntry.accessToken}` },
            });
            if (ordResp.ok) {
              const mlOrder = (await ordResp.json()) as Record<string, unknown>;
              const normalized = parseWebhookOrderPayload('mercadolivre', mlOrder);
              if (normalized) {
                const result = ingestMarketplaceOrder(sqliteDb, normalized, 'webhook_mercadolivre');
                if (result.affectedProductIds.length > 0) {
                  void pushStockToChannels(sqliteDb, result.affectedProductIds, 'mercadolivre');
                }
                res.json({ ok: true, orderId: result.orderId });
                return;
              }
            }
          } catch {
            // Fall through to generic acknowledgement
          }
        }
        res.json({ ok: true, acknowledged: true });
        return;
      }

      const normalized = parseWebhookOrderPayload(channel, payload);
      if (!normalized) {
        res.json({ ok: true, ignored: true });
        return;
      }

      const result = ingestMarketplaceOrder(sqliteDb, normalized, `webhook_${channel}`);
      if (result.affectedProductIds.length > 0) {
        void pushStockToChannels(sqliteDb, result.affectedProductIds, channel);
      }
      res.json({
        ok: true,
        orderId: result.orderId,
        stockDeductedNow: result.stockDeductedNow,
        netPayoutAmount: result.netPayoutAmount,
      });
    }
  );

  // ---------- Public Storefront Catalog & Direct Checkout (Fase Certa) ----------
  app.get('/api/store/catalog', (_req, res) => {
    const settings = sqliteDb.getRecord('store_settings', 'main') || createDefaultStoreSettings();
    const products = sqliteDb
      .listRecords('products')
      .map((row): Record<string, unknown> => ({ ...row.data, id: row.id }))
      .filter((p) => p['active'] !== false && p['showInStore'] !== false)
      .map((p) => ({
        id: String(p['id']),
        sku: String(p['sku'] || ''),
        name: String(p['name'] || ''),
        category: String(p['category'] || 'Materiais Elétricos'),
        description: String(p['description'] || ''),
        imageUrl: String(p['imageUrl'] || ''),
        brandName: String(p['brandName'] || ''),
        unit: String(p['unit'] || 'UN'),
        salePrice: Number(p['salePrice'] || 0),
        stockQty: Math.max(0, Number(p['stockQty'] || 0)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const gwStatus = getPaymentGatewayEnvStatus(sqliteDb);
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      store: {
        storeName: String(settings['storeName'] || 'Fase Certa Soluções Inteligentes'),
        tradeName: String(settings['tradeName'] || 'Fase Certa'),
        phone: String(settings['phone'] || '(62) 99397-7777'),
        address: String(settings['address'] || 'Rua GO-040, Qd. 70, Lt. 49, Sala 2 — Setor Garavelo B'),
        city: String(settings['city'] || 'Aparecida de Goiânia'),
        state: String(settings['state'] || 'GO'),
        logoDataUrl: String(settings['logoDataUrl'] || ''),
        pixKey: String(settings['pixKey'] || ''),
      },
      gateways: {
        mercadopagoConfigured: gwStatus.mercadopago.configured,
        infinitepayConfigured: gwStatus.infinitepay.configured,
        infinitepayHandle: gwStatus.infinitepay.handleLabel,
      },
      products,
    });
  });

  app.post('/api/store/checkout', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const customerName = String(body['customerName'] || '').trim();
      const customerPhone = String(body['customerPhone'] || '').trim();
      if (customerName.length < 2 || customerPhone.length < 8) {
        res.status(400).json({ error: 'Informe seu nome completo e WhatsApp para finalizar a compra.' });
        return;
      }
      const provider = body['provider'] === 'infinitepay' ? 'infinitepay' : 'mercadopago';
      const method = body['method'] === 'checkout_web' ? 'checkout_web' : 'pix';
      const rawItems = Array.isArray(body['items']) ? (body['items'] as Array<Record<string, unknown>>) : [];
      const items = rawItems.map((it) => ({
        productId: String(it['productId'] || ''),
        qty: Math.max(1, Math.floor(Number(it['qty']) || 1)),
      }));

      const result = await createStoreOrderAndPayment(sqliteDb, {
        items,
        customerName,
        customerPhone,
        customerDocument: String(body['customerDocument'] || ''),
        customerEmail: String(body['customerEmail'] || ''),
        deliveryType: body['deliveryType'] === 'entrega' ? 'entrega' : 'retirada',
        deliveryAddress: String(body['deliveryAddress'] || ''),
        notes: String(body['notes'] || ''),
        provider,
        method,
        installments: Number(body['installments'] || 1),
        source: 'loja_online',
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Não foi possível iniciar o pagamento.',
      });
    }
  });

  app.get('/api/store/orders/:id/status', async (req, res) => {
    const id = String(req.params.id || '').trim();
    let tx = sqliteDb.getRecord('payment_transactions', id);
    if (!tx) {
      res.status(404).json({ error: 'Pedido não encontrado.' });
      return;
    }

    if (req.query['refresh'] === '1' && tx['status'] === 'pendente') {
      try {
        const checked = await checkTransactionWithGatewayApi(sqliteDb, id);
        tx = checked.transaction;
        if (checked.affectedProductIds.length > 0) {
          void pushStockToChannels(sqliteDb, checked.affectedProductIds);
        }
      } catch {
        // Return current state silently on transient check error
      }
    }

    res.set('Cache-Control', 'no-store').json({
      ok: true,
      order: {
        id: String(tx['id']),
        orderNumber: String(tx['orderNumber'] || ''),
        status: String(tx['status'] || 'pendente'),
        provider: String(tx['provider'] || 'mercadopago'),
        method: String(tx['method'] || 'pix'),
        grossAmount: Number(tx['grossAmount'] || 0),
        checkoutUrl: String(tx['checkoutUrl'] || ''),
        pixQrCode: String(tx['pixQrCode'] || ''),
        pixQrCodeBase64: String(tx['pixQrCodeBase64'] || ''),
        receiptUrl: String(tx['receiptUrl'] || ''),
        paidAt: String(tx['paidAt'] || ''),
        items: Array.isArray(tx['items']) ? tx['items'] : [],
      },
    });
  });

  // ---------- Unified Payment Hub & Card Machines (Mercado Pago + InfinitePay) ----------
  const canOperatePayments = (actor?: AuthenticatedActor): boolean => {
    if (!actor) return false;
    if (actor.isMaster || actor.role === 'admin') return true;
    return (
      actorHasPerm(actor, 'canAccessCashier') ||
      actorHasPerm(actor, 'canAccessFinancial') ||
      actorHasPerm(actor, 'canSell') ||
      actorHasPerm(actor, 'canManageSettings')
    );
  };

  app.get('/api/payments/config', requireAuth, (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para visualizar gateways de pagamento.' });
      return;
    }
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      gateways: getPaymentGatewayEnvStatus(sqliteDb),
    });
  });

  app.post('/api/payments/link', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para gerar links de pagamento.' });
      return;
    }
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const customerName = String(body['customerName'] || '').trim() || 'Cliente Balcão';
      const provider = body['provider'] === 'infinitepay' ? 'infinitepay' : 'mercadopago';
      const method = body['method'] === 'pix' ? 'pix' : 'checkout_web';
      const rawItems = Array.isArray(body['items']) ? (body['items'] as Array<Record<string, unknown>>) : [];
      const items = rawItems.map((it) => ({
        productId: String(it['productId'] || ''),
        qty: Math.max(1, Math.floor(Number(it['qty']) || 1)),
      }));

      const result = await createStoreOrderAndPayment(sqliteDb, {
        items,
        customerName,
        customerPhone: String(body['customerPhone'] || ''),
        customerDocument: String(body['customerDocument'] || ''),
        deliveryType: 'retirada',
        notes: String(body['notes'] || ''),
        provider,
        method,
        installments: Number(body['installments'] || 1),
        source: 'link_cobranca',
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao gerar link de cobrança.',
      });
    }
  });

  app.post('/api/payments/pos', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para lançar vendas de maquininha.' });
      return;
    }
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const provider =
        body['provider'] === 'mercadopago'
          ? 'mercadopago'
          : body['provider'] === 'infinitepay'
            ? 'infinitepay'
            : 'maquininha_pos';
      const method =
        body['method'] === 'pix' ? 'pix' : body['method'] === 'debito' ? 'debito' : 'credito';
      const rawItems = Array.isArray(body['items']) ? (body['items'] as Array<Record<string, unknown>>) : [];

      const result = recordPosMachineSale(
        sqliteDb,
        {
          provider,
          method,
          installments: Number(body['installments'] || 1),
          cardBrand: String(body['cardBrand'] || ''),
          nsuCode: String(body['nsuCode'] || ''),
          customerName: String(body['customerName'] || 'Cliente Balcão'),
          grossAmount: typeof body['grossAmount'] === 'number' ? body['grossAmount'] : Number(body['grossAmount'] || 0),
          feeAmount:
            body['feeAmount'] !== undefined && body['feeAmount'] !== ''
              ? Number(body['feeAmount'])
              : undefined,
          saleId: String(body['saleId'] || ''),
          items: rawItems.map((it) => ({
            productId: String(it['productId'] || ''),
            qty: Math.max(1, Math.floor(Number(it['qty']) || 1)),
          })),
          notes: String(body['notes'] || ''),
        },
        { uid: req.user?.uid, name: req.user?.name }
      );

      if (result.affectedProductIds.length > 0) {
        await pushStockToChannels(sqliteDb, result.affectedProductIds);
      }

      res.json({ ok: true, transaction: result.transaction, affectedProductIds: result.affectedProductIds });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao registrar recebimento da maquininha.',
      });
    }
  });

  app.post('/api/payments/:id/check', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para consultar pagamentos.' });
      return;
    }
    try {
      const txId = String(req.params.id || '').trim();
      const result = await checkTransactionWithGatewayApi(sqliteDb, txId, {
        uid: req.user?.uid,
        name: req.user?.name,
      });
      if (result.affectedProductIds.length > 0) {
        await pushStockToChannels(sqliteDb, result.affectedProductIds);
      }
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao verificar pagamento no provedor.',
      });
    }
  });

  app.post('/api/payments/:id/confirm', requireAuth, async (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para confirmar recebimentos.' });
      return;
    }
    try {
      const txId = String(req.params.id || '').trim();
      const body = (req.body || {}) as Record<string, unknown>;
      const confirmed = confirmPaymentTransaction(sqliteDb, txId, {
        actorUid: req.user?.uid,
        actorName: req.user?.name,
        nsuCode: typeof body['nsuCode'] === 'string' ? body['nsuCode'] : undefined,
        cardBrand: typeof body['cardBrand'] === 'string' ? body['cardBrand'] : undefined,
      });
      if (confirmed.affectedProductIds.length > 0) {
        await pushStockToChannels(sqliteDb, confirmed.affectedProductIds);
      }
      res.json({ ok: true, ...confirmed });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao confirmar pagamento.',
      });
    }
  });

  app.post('/api/payments/:id/cancel', requireAuth, (req: AuthRequest, res) => {
    if (!canOperatePayments(req.user)) {
      res.status(403).json({ error: 'Sem permissão para cancelar cobranças.' });
      return;
    }
    const txId = String(req.params.id || '').trim();
    const existing = sqliteDb.getRecord('payment_transactions', txId);
    if (!existing) {
      res.status(404).json({ error: 'Transação não encontrada.' });
      return;
    }
    if (existing['status'] === 'aprovado') {
      res.status(400).json({ error: 'Não é possível cancelar uma cobrança já aprovada.' });
      return;
    }
    sqliteDb.upsertRecord('payment_transactions', txId, {
      ...existing,
      status: 'cancelado',
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // ---------- Payment Webhooks (Mercado Pago & InfinitePay) ----------
  app.post('/api/webhooks/payments/mercadopago', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const dataObj = (body['data'] || {}) as Record<string, unknown>;
    const paymentId = String(dataObj['id'] || req.query['data.id'] || req.query['id'] || '').trim();

    const sigValid = verifyMercadoPagoPaymentWebhookSignature({
      headers: req.headers,
      dataId: paymentId,
    });
    if (!sigValid) {
      res.status(401).json({ error: 'Assinatura Mercado Pago inválida.' });
      return;
    }

    const mpToken = (process.env['MERCADOPAGO_ACCESS_TOKEN'] || '').trim();
    if (mpToken && paymentId && /^\d+$/.test(paymentId)) {
      try {
        const resp = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Bearer ${mpToken}` },
        });
        if (resp.ok) {
          const mpPayment = (await resp.json()) as Record<string, unknown>;
          const orderNsu = String(mpPayment['external_reference'] || '');
          const tx = findTransactionByNsuOrExternal(sqliteDb, {
            orderNsu,
            externalPaymentId: paymentId,
          });
          if (tx && String(mpPayment['status'] || '') === 'approved') {
            const methodId = String(mpPayment['payment_type_id'] || '');
            const confirmed = confirmPaymentTransaction(sqliteDb, String(tx['id']), {
              actorUid: 'webhook_mercadopago',
              actorName: 'Webhook Mercado Pago',
              externalPaymentId: paymentId,
              paidAmount: Number(mpPayment['transaction_amount'] || tx['grossAmount'] || 0),
              methodOverride:
                methodId === 'bank_transfer'
                  ? 'pix'
                  : methodId === 'debit_card'
                    ? 'debito'
                    : 'credito',
              installmentsOverride: Number(mpPayment['installments'] || 1),
            });
            if (confirmed.affectedProductIds.length > 0) {
              void pushStockToChannels(sqliteDb, confirmed.affectedProductIds);
            }
          }
        }
      } catch (err) {
        console.warn('Mercado Pago webhook verification error:', err);
      }
    }

    res.status(200).json({ ok: true });
  });

  app.post('/api/webhooks/payments/infinitepay', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const orderNsu = String(body['order_nsu'] || '').trim();
    const txNsu = String(body['transaction_nsu'] || '').trim();
    const slug = String(body['invoice_slug'] || '').trim();

    if (!orderNsu) {
      res.status(200).json({ ok: true, ignored: true });
      return;
    }

    const tx = findTransactionByNsuOrExternal(sqliteDb, { orderNsu });
    if (!tx) {
      res.status(200).json({ ok: true, notFound: true });
      return;
    }

    try {
      const infHandle = (process.env['INFINITEPAY_HANDLE'] || '').trim().replace(/^@|\$/g, '');
      let verifiedPaid = false;
      let receiptUrl = String(body['receipt_url'] || '');
      let captureMethod = String(body['capture_method'] || 'credito').toLowerCase();
      let installments = Number(body['installments'] || 1);
      let paidAmountCents = Number(body['paid_amount'] || body['amount'] || 0);

      if (infHandle) {
        const checkResp = await fetch('https://api.checkout.infinitepay.io/payment_check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            handle: infHandle,
            order_nsu: orderNsu,
            slug: slug || String(tx['invoiceSlug'] || ''),
            transaction_nsu: txNsu,
          }),
        });
        const checkJson = (await checkResp.json().catch(() => ({}))) as Record<string, unknown>;
        verifiedPaid = checkResp.ok && checkJson['paid'] === true;
        if (checkJson['receipt_url']) receiptUrl = String(checkJson['receipt_url']);
        if (checkJson['capture_method']) captureMethod = String(checkJson['capture_method']).toLowerCase();
        if (checkJson['installments']) installments = Number(checkJson['installments']);
        if (checkJson['paid_amount']) paidAmountCents = Number(checkJson['paid_amount']);
      }

      if (verifiedPaid) {
        const confirmed = confirmPaymentTransaction(sqliteDb, String(tx['id']), {
          actorUid: 'webhook_infinitepay',
          actorName: 'Webhook InfinitePay',
          invoiceSlug: slug,
          nsuCode: txNsu,
          receiptUrl,
          paidAmount: paidAmountCents > 0 ? paidAmountCents / 100 : undefined,
          methodOverride:
            captureMethod === 'pix'
              ? 'pix'
              : captureMethod === 'debit'
                ? 'debito'
                : 'credito',
          installmentsOverride: installments,
        });
        if (confirmed.affectedProductIds.length > 0) {
          void pushStockToChannels(sqliteDb, confirmed.affectedProductIds);
        }
      }
    } catch (err) {
      console.warn('InfinitePay webhook error:', err);
    }

    res.status(200).json({ ok: true });
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Rota de API não encontrada.' });
  });

  seedDemoIntoServerStore(true);
  try {
    const dailyRun = sqliteDb.runDailyBackupIfDue(false);
    if (dailyRun.ran && dailyRun.snapshot) {
      console.log(
        `SQLite daily backup created (${dailyRun.snapshot.folderName}); pruned=${dailyRun.pruned}`
      );
    }
  } catch (err) {
    console.warn('Daily SQLite backup check failed on startup:', err);
  }

  return { app, sqliteDb, dataDir, ephemeralStorage };
}

export function getOrCreateExpressApp(): Promise<ExpressAppBundle> {
  if (!cachedBundlePromise) {
    cachedBundlePromise = createExpressApp().catch((err) => {
      cachedBundlePromise = null;
      throw err;
    });
  }
  return cachedBundlePromise;
}
