import crypto from 'node:crypto';
import type { SqliteErpStore } from './sqliteStore.ts';
import { getRedirectUri } from './oauthHelpers.ts';

export type MarketplaceChannel = 'mercadolivre' | 'shopify' | 'shopee' | 'tiktok';

export const VALID_MARKETPLACE_CHANNELS: MarketplaceChannel[] = [
  'mercadolivre',
  'shopify',
  'shopee',
  'tiktok',
];

export const CHANNEL_DISPLAY_NAMES: Record<MarketplaceChannel, string> = {
  mercadolivre: 'Mercado Livre',
  shopify: 'Shopify',
  shopee: 'Shopee',
  tiktok: 'TikTok Shop',
};

export interface ChannelEnvConfig {
  channel: MarketplaceChannel;
  label: string;
  configured: boolean;
  missingVars: string[];
  callbackPath: string;
  webhookPath: string;
  requiresShopDomain?: boolean;
}

export function isValidMarketplaceChannel(val: string): val is MarketplaceChannel {
  return VALID_MARKETPLACE_CHANNELS.includes(val as MarketplaceChannel);
}

export function validateShopifyDomain(raw: string): string | null {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!cleaned) return null;
  const withSuffix = cleaned.endsWith('.myshopify.com') ? cleaned : `${cleaned}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]{1,60}\.myshopify\.com$/.test(withSuffix)) {
    return null;
  }
  return withSuffix;
}

export function getChannelEnvConfig(channel: MarketplaceChannel): ChannelEnvConfig {
  const callbackPath = `/auth/callback/${channel}`;
  const webhookPath = `/api/webhooks/${channel}`;
  switch (channel) {
    case 'mercadolivre': {
      const id = (process.env['MERCADOLIVRE_CLIENT_ID'] || '').trim();
      const secret = (process.env['MERCADOLIVRE_CLIENT_SECRET'] || '').trim();
      const missing: string[] = [];
      if (!id) missing.push('MERCADOLIVRE_CLIENT_ID');
      if (!secret) missing.push('MERCADOLIVRE_CLIENT_SECRET');
      return {
        channel,
        label: CHANNEL_DISPLAY_NAMES[channel],
        configured: missing.length === 0,
        missingVars: missing,
        callbackPath,
        webhookPath,
      };
    }
    case 'shopify': {
      const id = (process.env['SHOPIFY_CLIENT_ID'] || '').trim();
      const secret = (process.env['SHOPIFY_CLIENT_SECRET'] || '').trim();
      const missing: string[] = [];
      if (!id) missing.push('SHOPIFY_CLIENT_ID');
      if (!secret) missing.push('SHOPIFY_CLIENT_SECRET');
      return {
        channel,
        label: CHANNEL_DISPLAY_NAMES[channel],
        configured: missing.length === 0,
        missingVars: missing,
        callbackPath,
        webhookPath,
        requiresShopDomain: true,
      };
    }
    case 'shopee': {
      const id = (process.env['SHOPEE_PARTNER_ID'] || '').trim();
      const key = (process.env['SHOPEE_PARTNER_KEY'] || '').trim();
      const missing: string[] = [];
      if (!id) missing.push('SHOPEE_PARTNER_ID');
      if (!key) missing.push('SHOPEE_PARTNER_KEY');
      return {
        channel,
        label: CHANNEL_DISPLAY_NAMES[channel],
        configured: missing.length === 0,
        missingVars: missing,
        callbackPath,
        webhookPath,
      };
    }
    case 'tiktok': {
      const key = (process.env['TIKTOK_SHOP_APP_KEY'] || '').trim();
      const secret = (process.env['TIKTOK_SHOP_APP_SECRET'] || '').trim();
      const missing: string[] = [];
      if (!key) missing.push('TIKTOK_SHOP_APP_KEY');
      if (!secret) missing.push('TIKTOK_SHOP_APP_SECRET');
      return {
        channel,
        label: CHANNEL_DISPLAY_NAMES[channel],
        configured: missing.length === 0,
        missingVars: missing,
        callbackPath,
        webhookPath,
      };
    }
  }
}

export function buildProviderAuthorizeUrl(params: {
  channel: MarketplaceChannel;
  state: string;
  shopDomain?: string;
}): string {
  const redirectUri = getRedirectUri(`/auth/callback/${params.channel}`);
  switch (params.channel) {
    case 'mercadolivre': {
      const clientId = (process.env['MERCADOLIVRE_CLIENT_ID'] || '').trim();
      if (!clientId) throw new Error('MERCADOLIVRE_CLIENT_ID não configurado em Settings > Secrets.');
      const q = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        state: params.state,
      });
      return `https://auth.mercadolivre.com.br/authorization?${q.toString()}`;
    }
    case 'shopify': {
      const clientId = (process.env['SHOPIFY_CLIENT_ID'] || '').trim();
      if (!clientId) throw new Error('SHOPIFY_CLIENT_ID não configurado em Settings > Secrets.');
      const domain = validateShopifyDomain(params.shopDomain || '');
      if (!domain) {
        throw new Error('Informe o domínio válido da loja Shopify (ex: minhaloja.myshopify.com).');
      }
      const q = new URLSearchParams({
        client_id: clientId,
        scope: 'read_orders,read_products,write_inventory,read_inventory,read_locations',
        redirect_uri: redirectUri,
        state: params.state,
      });
      return `https://${domain}/admin/oauth/authorize?${q.toString()}`;
    }
    case 'shopee': {
      const partnerId = (process.env['SHOPEE_PARTNER_ID'] || '').trim();
      const partnerKey = (process.env['SHOPEE_PARTNER_KEY'] || '').trim();
      if (!partnerId || !partnerKey) {
        throw new Error('SHOPEE_PARTNER_ID e SHOPEE_PARTNER_KEY devem estar configurados em Settings > Secrets.');
      }
      const apiPath = '/api/v2/shop/auth_partner';
      const timestamp = Math.floor(Date.now() / 1000);
      const baseString = `${partnerId}${apiPath}${timestamp}`;
      const sign = crypto.createHmac('sha256', partnerKey).update(baseString).digest('hex');
      const q = new URLSearchParams({
        partner_id: partnerId,
        timestamp: String(timestamp),
        sign,
        redirect: `${redirectUri}?state=${encodeURIComponent(params.state)}`,
      });
      return `https://partner.shopeemobile.com${apiPath}?${q.toString()}`;
    }
    case 'tiktok': {
      const appKey = (process.env['TIKTOK_SHOP_APP_KEY'] || '').trim();
      if (!appKey) {
        throw new Error('TIKTOK_SHOP_APP_KEY não configurado em Settings > Secrets.');
      }
      const q = new URLSearchParams({
        app_key: appKey,
        state: params.state,
      });
      return `https://services.tiktokshop.com/open/authorize?${q.toString()}`;
    }
  }
}

export async function exchangeOAuthCodeForToken(params: {
  channel: MarketplaceChannel;
  code: string;
  shopDomain?: string;
  shopId?: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  shopId?: string;
  shopDomain?: string;
  sellerId?: string;
  expiresAt?: string;
  shopName?: string;
  extra?: Record<string, unknown>;
}> {
  const redirectUri = getRedirectUri(`/auth/callback/${params.channel}`);

  switch (params.channel) {
    case 'mercadolivre': {
      const clientId = (process.env['MERCADOLIVRE_CLIENT_ID'] || '').trim();
      const clientSecret = (process.env['MERCADOLIVRE_CLIENT_SECRET'] || '').trim();
      const resp = await fetch('https://api.mercadolibre.com/oauth/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code: params.code,
          redirect_uri: redirectUri,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        user_id?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !json.access_token) {
        throw new Error(json.message || json.error || 'Falha ao autenticar com Mercado Livre.');
      }
      let shopName = `Mercado Livre #${json.user_id || ''}`.trim();
      try {
        const meResp = await fetch('https://api.mercadolibre.com/users/me', {
          headers: { Authorization: `Bearer ${json.access_token}` },
        });
        if (meResp.ok) {
          const me = (await meResp.json()) as { nickname?: string; id?: number };
          if (me.nickname) shopName = me.nickname;
        }
      } catch {
        // optional profile lookup
      }
      const expiresAt = json.expires_in
        ? new Date(Date.now() + json.expires_in * 1000).toISOString()
        : '';
      return {
        accessToken: json.access_token,
        refreshToken: json.refresh_token || '',
        sellerId: json.user_id ? String(json.user_id) : '',
        expiresAt,
        shopName,
      };
    }

    case 'shopify': {
      const clientId = (process.env['SHOPIFY_CLIENT_ID'] || '').trim();
      const clientSecret = (process.env['SHOPIFY_CLIENT_SECRET'] || '').trim();
      const domain = validateShopifyDomain(params.shopDomain || '');
      if (!domain) throw new Error('Domínio Shopify inválido no callback.');
      const resp = await fetch(`https://${domain}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code: params.code,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        access_token?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      };
      if (!resp.ok || !json.access_token) {
        throw new Error(json.error_description || json.error || 'Falha ao obter token Shopify.');
      }
      let locationId = '';
      let shopName = domain.replace('.myshopify.com', '');
      try {
        const shopResp = await fetch(`https://${domain}/admin/api/2025-01/shop.json`, {
          headers: { 'X-Shopify-Access-Token': json.access_token },
        });
        if (shopResp.ok) {
          const sData = (await shopResp.json()) as { shop?: { name?: string; primary_location_id?: number } };
          if (sData.shop?.name) shopName = sData.shop.name;
          if (sData.shop?.primary_location_id) locationId = String(sData.shop.primary_location_id);
        }
      } catch {
        // optional shop metadata lookup
      }
      return {
        accessToken: json.access_token,
        shopDomain: domain,
        shopId: locationId,
        shopName,
        extra: { locationId, scope: json.scope || '' },
      };
    }

    case 'shopee': {
      const partnerId = Number((process.env['SHOPEE_PARTNER_ID'] || '').trim());
      const partnerKey = (process.env['SHOPEE_PARTNER_KEY'] || '').trim();
      const shopIdNum = Number(params.shopId || 0);
      if (!partnerId || !partnerKey || !shopIdNum) {
        throw new Error('Credenciais ou shop_id da Shopee ausentes.');
      }
      const apiPath = '/api/v2/auth/token/get';
      const timestamp = Math.floor(Date.now() / 1000);
      const sign = crypto
        .createHmac('sha256', partnerKey)
        .update(`${partnerId}${apiPath}${timestamp}`)
        .digest('hex');
      const url = `https://partner.shopeemobile.com${apiPath}?partner_id=${partnerId}&timestamp=${timestamp}&sign=${sign}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: params.code,
          shop_id: shopIdNum,
          partner_id: partnerId,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expire_in?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !json.access_token) {
        throw new Error(json.message || json.error || 'Falha ao obter token Shopee.');
      }
      return {
        accessToken: json.access_token,
        refreshToken: json.refresh_token || '',
        shopId: String(shopIdNum),
        expiresAt: json.expire_in ? new Date(Date.now() + json.expire_in * 1000).toISOString() : '',
        shopName: `Shopee #${shopIdNum}`,
      };
    }

    case 'tiktok': {
      const appKey = (process.env['TIKTOK_SHOP_APP_KEY'] || '').trim();
      const appSecret = (process.env['TIKTOK_SHOP_APP_SECRET'] || '').trim();
      const q = new URLSearchParams({
        app_key: appKey,
        app_secret: appSecret,
        auth_code: params.code,
        grant_type: 'authorized_code',
      });
      const resp = await fetch(`https://auth.tiktok-shops.com/api/v2/token/get?${q.toString()}`);
      const json = (await resp.json().catch(() => ({}))) as {
        code?: number;
        message?: string;
        data?: {
          access_token?: string;
          refresh_token?: string;
          access_token_expire_in?: number;
          seller_name?: string;
          open_id?: string;
        };
      };
      if (!resp.ok || json.code !== 0 || !json.data?.access_token) {
        throw new Error(json.message || 'Falha ao autenticar TikTok Shop.');
      }
      return {
        accessToken: json.data.access_token,
        refreshToken: json.data.refresh_token || '',
        sellerId: json.data.open_id || '',
        shopName: json.data.seller_name || 'TikTok Shop',
        expiresAt: json.data.access_token_expire_in
          ? new Date(json.data.access_token_expire_in * 1000).toISOString()
          : '',
      };
    }
  }
}

// ---------- Webhook Cryptographic Verification ----------
export function verifyWebhookSignature(params: {
  channel: MarketplaceChannel;
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
  fullUrl?: string;
}): { valid: boolean; reason?: string } {
  const getHeader = (name: string): string => {
    const v = params.headers[name.toLowerCase()];
    return Array.isArray(v) ? String(v[0] || '') : String(v || '');
  };

  switch (params.channel) {
    case 'shopify': {
      const secret = (process.env['SHOPIFY_CLIENT_SECRET'] || '').trim();
      if (!secret) return { valid: false, reason: 'SHOPIFY_CLIENT_SECRET não configurado' };
      const hmacHeader = getHeader('x-shopify-hmac-sha256');
      if (!hmacHeader) return { valid: false, reason: 'Cabeçalho x-shopify-hmac-sha256 ausente' };
      const expected = crypto.createHmac('sha256', secret).update(params.rawBody).digest('base64');
      const a = Buffer.from(hmacHeader, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true }
        : { valid: false, reason: 'Assinatura HMAC Shopify inválida' };
    }
    case 'shopee': {
      const partnerKey = (process.env['SHOPEE_PARTNER_KEY'] || '').trim();
      if (!partnerKey) return { valid: false, reason: 'SHOPEE_PARTNER_KEY não configurado' };
      const authHeader = getHeader('authorization');
      if (!authHeader) return { valid: false, reason: 'Cabeçalho Authorization Shopee ausente' };
      const baseStr = `${params.fullUrl || ''}|${params.rawBody.toString('utf8')}`;
      const expected = crypto.createHmac('sha256', partnerKey).update(baseStr).digest('hex');
      const a = Buffer.from(authHeader.toLowerCase(), 'utf8');
      const b = Buffer.from(expected.toLowerCase(), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true }
        : { valid: false, reason: 'Assinatura HMAC Shopee inválida' };
    }
    case 'tiktok': {
      const appKey = (process.env['TIKTOK_SHOP_APP_KEY'] || '').trim();
      const appSecret = (process.env['TIKTOK_SHOP_APP_SECRET'] || '').trim();
      if (!appSecret) return { valid: false, reason: 'TIKTOK_SHOP_APP_SECRET não configurado' };
      const sigHeader = getHeader('x-tts-signature') || getHeader('authorization');
      if (!sigHeader) return { valid: false, reason: 'Cabeçalho de assinatura TikTok Shop ausente' };
      const expected = crypto
        .createHmac('sha256', appSecret)
        .update(`${appKey}${params.rawBody.toString('utf8')}`)
        .digest('hex');
      const a = Buffer.from(sigHeader.toLowerCase(), 'utf8');
      const b = Buffer.from(expected.toLowerCase(), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true }
        : { valid: false, reason: 'Assinatura HMAC TikTok Shop inválida' };
    }
    case 'mercadolivre': {
      const secret = (process.env['MERCADOLIVRE_CLIENT_SECRET'] || '').trim();
      if (!secret) return { valid: false, reason: 'MERCADOLIVRE_CLIENT_SECRET não configurado' };
      const xSig = getHeader('x-signature');
      const xReqId = getHeader('x-request-id');
      if (!xSig) return { valid: false, reason: 'Cabeçalho x-signature Mercado Livre ausente' };
      const parts: Record<string, string> = {};
      for (const seg of xSig.split(',')) {
        const [k, v] = seg.split('=');
        if (k && v) parts[k.trim()] = v.trim();
      }
      if (!parts.ts || !parts.v1) {
        return { valid: false, reason: 'Formato de x-signature inválido' };
      }
      let dataId = '';
      try {
        const bodyObj = JSON.parse(params.rawBody.toString('utf8')) as { resource?: string; data?: { id?: string } };
        dataId = String(bodyObj.data?.id || bodyObj.resource || '');
      } catch {
        dataId = '';
      }
      const manifest = `id:${dataId};request-id:${xReqId};ts:${parts.ts};`;
      const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
      const a = Buffer.from(parts.v1.toLowerCase(), 'utf8');
      const b = Buffer.from(expected.toLowerCase(), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true }
        : { valid: false, reason: 'Assinatura x-signature Mercado Livre inválida' };
    }
  }
}

// ---------- Normalized Order Payload & Accounting Ingestion ----------
export interface NormalizedMarketplaceItemInput {
  externalProductId?: string;
  externalSku: string;
  title: string;
  qty: number;
  unitPrice: number;
}

export interface NormalizedMarketplaceOrderInput {
  channel: MarketplaceChannel;
  externalOrderId: string;
  orderNumber: string;
  buyerName: string;
  buyerDocument?: string;
  status: 'pendente' | 'pago' | 'enviado' | 'entregue' | 'cancelado' | 'devolvido';
  orderDate: string; // YYYY-MM-DD
  grossAmount: number;
  buyerShippingAmount: number;
  marketplaceFeeAmount: number;
  paymentProcessingFee: number;
  sellerShippingCost: number;
  subsidyOrDiscount: number;
  taxWithheld: number;
  payoutStatus?: 'pendente' | 'liberado' | 'conciliado' | 'estornado';
  items: NormalizedMarketplaceItemInput[];
  source: 'webhook' | 'api_sync' | 'manual_import' | 'webhook_test';
}

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function appendSyncLog(
  sqliteDb: SqliteErpStore,
  entry: {
    channel: MarketplaceChannel | 'sistema';
    direction: 'inbound' | 'outbound';
    eventType: string;
    status: 'ok' | 'warning' | 'error';
    summary: string;
    referenceId?: string;
  }
): void {
  const now = new Date().toISOString();
  const id = `mlog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  sqliteDb.upsertRecord('marketplace_sync_logs', id, {
    id,
    channel: entry.channel,
    direction: entry.direction,
    eventType: entry.eventType,
    status: entry.status,
    summary: entry.summary,
    referenceId: entry.referenceId || '',
    createdAt: now,
    updatedAt: now,
  });
}

export function ingestMarketplaceOrder(
  sqliteDb: SqliteErpStore,
  input: NormalizedMarketplaceOrderInput,
  actorUid = 'marketplace_sync'
): {
  orderId: string;
  alreadyProcessed: boolean;
  stockDeductedNow: boolean;
  stockRestoredNow: boolean;
  affectedProductIds: string[];
  unmatchedSkus: string[];
  netPayoutAmount: number;
} {
  const orderId = `${input.channel}__${input.externalOrderId}`;
  const nowIso = new Date().toISOString();

  return sqliteDb.withTransaction(() => {
    const existing = sqliteDb.getRecord('marketplace_orders', orderId);
    const allProducts = sqliteDb.listRecords('products');
    const allListings = sqliteDb.listRecords('marketplace_listings');

    const findProductForItem = (item: NormalizedMarketplaceItemInput) => {
      // 1) Explicit mapping in marketplace_listings
      const listing = allListings.find((l) => {
        if (String(l.data.channel || '') !== input.channel) return false;
        const extProd = String(l.data.externalProductId || '').trim();
        const extSku = String(l.data.externalSku || '').trim().toLowerCase();
        if (item.externalProductId && extProd && extProd === item.externalProductId) return true;
        if (item.externalSku && extSku && extSku === item.externalSku.trim().toLowerCase()) return true;
        return false;
      });
      if (listing?.data.productId) {
        const matched = allProducts.find((p) => p.id === String(listing.data.productId));
        if (matched) return matched;
      }

      // 2) Exact SKU or Barcode match in products
      const cleanSku = item.externalSku.trim().toLowerCase();
      if (!cleanSku) return null;
      return (
        allProducts.find((p) => {
          const sku = String(p.data.sku || '').trim().toLowerCase();
          const barcode = String(p.data.barcode || '').trim().toLowerCase();
          return (sku && sku === cleanSku) || (barcode && barcode === cleanSku);
        }) || null
      );
    };

    const resolvedItems: Array<{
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
    }> = [];

    const unmatchedSkus: string[] = [];
    const affectedProductIds = new Set<string>();
    let totalCogs = 0;

    for (const rawItem of input.items) {
      const qty = Math.max(1, Number(rawItem.qty) || 1);
      const unitPrice = roundMoney(rawItem.unitPrice);
      const matched = findProductForItem(rawItem);
      const unitCost = matched ? Number(matched.data.costPrice || 0) : 0;
      totalCogs += unitCost * qty;

      if (matched) {
        affectedProductIds.add(matched.id);
        // Ensure a listing link exists for future bidirectional sync
        const listingId = `${input.channel}__${matched.id}`;
        const existingListing = sqliteDb.getRecord('marketplace_listings', listingId);
        if (!existingListing) {
          sqliteDb.upsertRecord('marketplace_listings', listingId, {
            id: listingId,
            channel: input.channel,
            productId: matched.id,
            productName: String(matched.data.name || rawItem.title),
            internalSku: String(matched.data.sku || ''),
            externalProductId: rawItem.externalProductId || rawItem.externalSku,
            externalSku: rawItem.externalSku || String(matched.data.sku || ''),
            externalTitle: rawItem.title,
            listingPrice: unitPrice || Number(matched.data.salePrice || 0),
            syncStockEnabled: true,
            lastSyncedStock: Number(matched.data.stockQty || 0),
            lastSyncStatus: 'vinculado',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      } else {
        unmatchedSkus.push(rawItem.externalSku || rawItem.title);
      }

      resolvedItems.push({
        externalProductId: rawItem.externalProductId || '',
        externalSku: rawItem.externalSku,
        title: rawItem.title,
        qty,
        unitPrice,
        totalPrice: roundMoney(qty * unitPrice),
        matchedProductId: matched ? matched.id : '',
        matchedProductName: matched ? String(matched.data.name || '') : '',
        matchedSku: matched ? String(matched.data.sku || '') : '',
        unitCost: roundMoney(unitCost),
      });
    }

    const wasDeducted = Boolean(existing?.stockDeducted);
    const wasRestored = Boolean(existing?.stockRestored);
    const isCancelled = input.status === 'cancelado' || input.status === 'devolvido';
    const shouldDeduct = !isCancelled && input.status !== 'pendente';

    let stockDeductedNow = false;
    let stockRestoredNow = false;
    let stockDeducted = wasDeducted;
    let stockRestored = wasRestored;

    // Deduct stock atomically if not yet deducted
    if (shouldDeduct && !wasDeducted) {
      for (const item of resolvedItems) {
        if (!item.matchedProductId) continue;
        const prod = sqliteDb.getRecord('products', item.matchedProductId);
        if (!prod) continue;
        const currentQty = Number(prod.stockQty || 0);
        const nextQty = Math.max(0, Number((currentQty - item.qty).toFixed(4)));
        sqliteDb.upsertRecord('products', item.matchedProductId, {
          ...prod,
          stockQty: nextQty,
          updatedAt: nowIso,
        });
      }
      stockDeducted = true;
      stockDeductedNow = true;
    } else if (isCancelled && wasDeducted && !wasRestored) {
      // Restore stock atomically on cancellation/return
      for (const item of resolvedItems) {
        if (!item.matchedProductId) continue;
        const prod = sqliteDb.getRecord('products', item.matchedProductId);
        if (!prod) continue;
        const currentQty = Number(prod.stockQty || 0);
        const nextQty = Number((currentQty + item.qty).toFixed(4));
        sqliteDb.upsertRecord('products', item.matchedProductId, {
          ...prod,
          stockQty: nextQty,
          updatedAt: nowIso,
        });
      }
      stockRestored = true;
      stockRestoredNow = true;
    }

    const grossAmount = roundMoney(input.grossAmount);
    const buyerShippingAmount = roundMoney(input.buyerShippingAmount);
    const marketplaceFeeAmount = roundMoney(input.marketplaceFeeAmount);
    const paymentProcessingFee = roundMoney(input.paymentProcessingFee);
    const sellerShippingCost = roundMoney(input.sellerShippingCost);
    const subsidyOrDiscount = roundMoney(input.subsidyOrDiscount);
    const taxWithheld = roundMoney(input.taxWithheld);
    const cogsCost = roundMoney(totalCogs);
    const totalChannelDeductions = roundMoney(
      marketplaceFeeAmount + paymentProcessingFee + sellerShippingCost + taxWithheld
    );
    const netPayoutAmount = roundMoney(
      grossAmount + buyerShippingAmount - totalChannelDeductions
    );
    const contributionMargin = roundMoney(netPayoutAmount - cogsCost);
    const payoutStatus = isCancelled
      ? 'estornado'
      : input.payoutStatus || (input.status === 'entregue' ? 'liberado' : 'pendente');

    const orderDate = /^\d{4}-\d{2}-\d{2}$/.test(input.orderDate)
      ? input.orderDate
      : nowIso.slice(0, 10);

    const recordPayload = {
      id: orderId,
      channel: input.channel,
      channelLabel: CHANNEL_DISPLAY_NAMES[input.channel],
      externalOrderId: input.externalOrderId,
      orderNumber: input.orderNumber,
      buyerName: input.buyerName || 'Cliente Marketplace',
      buyerDocument: input.buyerDocument || '',
      status: input.status,
      orderDate,
      items: resolvedItems,
      grossAmount,
      buyerShippingAmount,
      marketplaceFeeAmount,
      paymentProcessingFee,
      sellerShippingCost,
      subsidyOrDiscount,
      taxWithheld,
      totalChannelDeductions,
      netPayoutAmount,
      cogsCost,
      contributionMargin,
      payoutStatus,
      stockDeducted,
      stockRestored,
      accountingPosted: !isCancelled,
      unmatchedSkus,
      source: input.source,
      createdAt: (existing?.createdAt as string) || nowIso,
      updatedAt: nowIso,
    };

    sqliteDb.upsertRecord('marketplace_orders', orderId, recordPayload);

    // Post or update accounting entries in cash_movements (idempotent keys)
    const revMovId = `mov_mkt_rev_${orderId}`;
    const feeMovId = `mov_mkt_fee_${orderId}`;
    const shipMovId = `mov_mkt_ship_${orderId}`;
    const revCancelMovId = `mov_mkt_estorno_${orderId}`;
    const channelLabel = CHANNEL_DISPLAY_NAMES[input.channel];

    if (!isCancelled && input.status !== 'pendente') {
      const totalGrossInflow = roundMoney(grossAmount + buyerShippingAmount);
      if (totalGrossInflow > 0) {
        sqliteDb.upsertRecord('cash_movements', revMovId, {
          id: revMovId,
          type: 'entrada',
          category: 'Venda Marketplace',
          description: `[${channelLabel}] Pedido #${input.orderNumber} (${input.buyerName})`,
          amount: totalGrossInflow,
          paymentMethod: channelLabel,
          referenceId: orderId,
          channel: input.channel,
          sessionDate: orderDate,
          createdByUid: actorUid,
          createdByName: `Integração ${channelLabel}`,
          createdAt: (sqliteDb.getRecord('cash_movements', revMovId)?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        });
      }

      const totalFees = roundMoney(marketplaceFeeAmount + paymentProcessingFee + taxWithheld);
      if (totalFees > 0) {
        sqliteDb.upsertRecord('cash_movements', feeMovId, {
          id: feeMovId,
          type: 'saida',
          category: 'Taxas Marketplace',
          description: `[${channelLabel}] Comissões e Tarifas Pedido #${input.orderNumber}`,
          amount: totalFees,
          paymentMethod: channelLabel,
          referenceId: orderId,
          channel: input.channel,
          sessionDate: orderDate,
          createdByUid: actorUid,
          createdByName: `Integração ${channelLabel}`,
          createdAt: (sqliteDb.getRecord('cash_movements', feeMovId)?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        });
      }

      if (sellerShippingCost > 0) {
        sqliteDb.upsertRecord('cash_movements', shipMovId, {
          id: shipMovId,
          type: 'saida',
          category: 'Frete Marketplace',
          description: `[${channelLabel}] Frete / Coleta Pedido #${input.orderNumber}`,
          amount: sellerShippingCost,
          paymentMethod: channelLabel,
          referenceId: orderId,
          channel: input.channel,
          sessionDate: orderDate,
          createdByUid: actorUid,
          createdByName: `Integração ${channelLabel}`,
          createdAt: (sqliteDb.getRecord('cash_movements', shipMovId)?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        });
      }
    } else if (isCancelled && sqliteDb.getRecord('cash_movements', revMovId)) {
      sqliteDb.upsertRecord('cash_movements', revCancelMovId, {
        id: revCancelMovId,
        type: 'saida',
        category: 'Estorno Marketplace',
        description: `[${channelLabel}] Estorno Pedido Cancelado #${input.orderNumber}`,
        amount: netPayoutAmount > 0 ? netPayoutAmount : grossAmount,
        paymentMethod: channelLabel,
        referenceId: orderId,
        channel: input.channel,
        sessionDate: nowIso.slice(0, 10),
        createdByUid: actorUid,
        createdByName: `Integração ${channelLabel}`,
        createdAt: (sqliteDb.getRecord('cash_movements', revCancelMovId)?.createdAt as string) || nowIso,
        updatedAt: nowIso,
      });
    }

    appendSyncLog(sqliteDb, {
      channel: input.channel,
      direction: 'inbound',
      eventType: input.source,
      status: unmatchedSkus.length > 0 ? 'warning' : 'ok',
      summary: stockDeductedNow
        ? `Pedido #${input.orderNumber} importado: estoque baixado, receita bruta R$ ${grossAmount.toFixed(2)} e líquido R$ ${netPayoutAmount.toFixed(2)} lançados no financeiro.`
        : stockRestoredNow
          ? `Pedido #${input.orderNumber} cancelado/devolvido: estoque estornado e lançamento financeiro revertido.`
          : `Pedido #${input.orderNumber} atualizado (${input.status}).${unmatchedSkus.length ? ` SKUs sem vínculo: ${unmatchedSkus.join(', ')}` : ''}`,
      referenceId: orderId,
    });

    return {
      orderId,
      alreadyProcessed: Boolean(existing) && !stockDeductedNow && !stockRestoredNow,
      stockDeductedNow,
      stockRestoredNow,
      affectedProductIds: Array.from(affectedProductIds),
      unmatchedSkus,
      netPayoutAmount,
    };
  });
}

// ---------- Outbound Real-Time Stock Push to Connected Channels ----------
export async function pushStockToChannels(
  sqliteDb: SqliteErpStore,
  productIds: string[],
  excludeChannel?: MarketplaceChannel
): Promise<{
  pushed: number;
  remoteApiSynced: number;
  errors: string[];
}> {
  if (!productIds.length) return { pushed: 0, remoteApiSynced: 0, errors: [] };
  const productSet = new Set(productIds);
  const listings = sqliteDb
    .listRecords('marketplace_listings')
    .filter(
      (l) =>
        productSet.has(String(l.data.productId || '')) &&
        l.data.syncStockEnabled !== false &&
        (!excludeChannel || String(l.data.channel || '') !== excludeChannel)
    );

  let pushed = 0;
  let remoteApiSynced = 0;
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  for (const listing of listings) {
    const channel = String(listing.data.channel || '') as MarketplaceChannel;
    if (!isValidMarketplaceChannel(channel)) continue;
    const product = sqliteDb.getRecord('products', String(listing.data.productId || ''));
    if (!product) continue;

    const newStock = Math.max(0, Math.floor(Number(product.stockQty || 0)));
    const extProductId = String(listing.data.externalProductId || '').trim();
    const extVariationId = String(listing.data.externalVariationId || '').trim();
    const tokenEntry = sqliteDb.getMarketplaceToken(channel);
    let syncStatus = 'aguardando_oauth';
    let remoteOk = false;

    try {
      if (tokenEntry?.accessToken && extProductId) {
        if (channel === 'mercadolivre') {
          const resp = await fetch(`https://api.mercadolibre.com/items/${encodeURIComponent(extProductId)}`, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${tokenEntry.accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(
              extVariationId
                ? { variations: [{ id: Number(extVariationId) || extVariationId, available_quantity: newStock }] }
                : { available_quantity: newStock }
            ),
          });
          if (!resp.ok) {
            const errTxt = await resp.text();
            throw new Error(`ML ${resp.status}: ${errTxt.slice(0, 120)}`);
          }
          remoteOk = true;
          syncStatus = 'sincronizado';
        } else if (channel === 'shopify' && tokenEntry.shopDomain) {
          const locationId = String(tokenEntry.shopId || tokenEntry.extra?.locationId || '');
          if (locationId && extVariationId) {
            const resp = await fetch(
              `https://${tokenEntry.shopDomain}/admin/api/2025-01/inventory_levels/set.json`,
              {
                method: 'POST',
                headers: {
                  'X-Shopify-Access-Token': tokenEntry.accessToken,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  location_id: Number(locationId) || locationId,
                  inventory_item_id: Number(extVariationId) || extVariationId,
                  available: newStock,
                }),
              }
            );
            if (!resp.ok) {
              const errTxt = await resp.text();
              throw new Error(`Shopify ${resp.status}: ${errTxt.slice(0, 120)}`);
            }
            remoteOk = true;
            syncStatus = 'sincronizado';
          } else {
            syncStatus = 'faltando_inventory_item_id';
          }
        } else if (channel === 'shopee' && tokenEntry.shopId) {
          const partnerId = Number((process.env['SHOPEE_PARTNER_ID'] || '').trim());
          const partnerKey = (process.env['SHOPEE_PARTNER_KEY'] || '').trim();
          const apiPath = '/api/v2/product/update_stock';
          const timestamp = Math.floor(Date.now() / 1000);
          const sign = crypto
            .createHmac('sha256', partnerKey)
            .update(`${partnerId}${apiPath}${timestamp}${tokenEntry.accessToken}${tokenEntry.shopId}`)
            .digest('hex');
          const url = `https://partner.shopeemobile.com${apiPath}?partner_id=${partnerId}&timestamp=${timestamp}&access_token=${encodeURIComponent(tokenEntry.accessToken)}&shop_id=${encodeURIComponent(tokenEntry.shopId)}&sign=${sign}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              item_id: Number(extProductId) || extProductId,
              stock_list: [
                {
                  model_id: Number(extVariationId) || 0,
                  seller_stock: [{ stock: newStock }],
                },
              ],
            }),
          });
          if (!resp.ok) {
            const errTxt = await resp.text();
            throw new Error(`Shopee ${resp.status}: ${errTxt.slice(0, 120)}`);
          }
          remoteOk = true;
          syncStatus = 'sincronizado';
        } else if (channel === 'tiktok') {
          const appKey = (process.env['TIKTOK_SHOP_APP_KEY'] || '').trim();
          const resp = await fetch(
            `https://open-api.tiktokglobalshop.com/product/202309/products/${encodeURIComponent(extProductId)}/inventory/update?app_key=${encodeURIComponent(appKey)}`,
            {
              method: 'POST',
              headers: {
                'x-tts-access-token': tokenEntry.accessToken,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                skus: [
                  {
                    id: extVariationId || extProductId,
                    inventory: [{ quantity: newStock }],
                  },
                ],
              }),
            }
          );
          if (!resp.ok) {
            const errTxt = await resp.text();
            throw new Error(`TikTok ${resp.status}: ${errTxt.slice(0, 120)}`);
          }
          remoteOk = true;
          syncStatus = 'sincronizado';
        }
      }
    } catch (err) {
      syncStatus = 'erro_api';
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`[${CHANNEL_DISPLAY_NAMES[channel]}] ${msg}`);
    }

    sqliteDb.upsertRecord('marketplace_listings', listing.id, {
      ...listing.data,
      lastSyncedStock: newStock,
      lastSyncStatus: syncStatus,
      lastSyncedAt: nowIso,
      updatedAt: nowIso,
    });
    pushed += 1;
    if (remoteOk) {
      remoteApiSynced += 1;
      appendSyncLog(sqliteDb, {
        channel,
        direction: 'outbound',
        eventType: 'stock_push',
        status: 'ok',
        summary: `Saldo do SKU ${listing.data.internalSku || extProductId} atualizado para ${newStock} un. na API do ${CHANNEL_DISPLAY_NAMES[channel]}.`,
        referenceId: listing.id,
      });
    }
  }

  return { pushed, remoteApiSynced, errors };
}

// ---------- Webhook Payload Normalizers ----------
export function parseWebhookOrderPayload(
  channel: MarketplaceChannel,
  rawObj: Record<string, unknown>
): NormalizedMarketplaceOrderInput | null {
  const today = new Date().toISOString().slice(0, 10);

  if (channel === 'shopify') {
    const id = String(rawObj.id || rawObj.order_number || '');
    if (!id) return null;
    const lineItems = Array.isArray(rawObj.line_items)
      ? (rawObj.line_items as Array<Record<string, unknown>>)
      : [];
    const shippingLines = Array.isArray(rawObj.shipping_lines)
      ? (rawObj.shipping_lines as Array<Record<string, unknown>>)
      : [];
    const totalPrice = Number(rawObj.total_price || 0);
    const subtotalPrice = Number(rawObj.subtotal_price || totalPrice);
    const buyerShip = shippingLines.reduce((acc, s) => acc + (Number(s.price || 0) || 0), 0);
    const finStatus = String(rawObj.financial_status || '').toLowerCase();
    const cancelledAt = rawObj.cancelled_at;
    const status: NormalizedMarketplaceOrderInput['status'] = cancelledAt || finStatus === 'refunded' || finStatus === 'voided'
      ? 'cancelado'
      : finStatus === 'paid' || finStatus === 'partially_paid'
        ? 'pago'
        : 'pendente';

    const customer = (rawObj.customer || {}) as Record<string, unknown>;
    const buyerName =
      [customer.first_name, customer.last_name].filter(Boolean).join(' ') ||
      String(rawObj.email || 'Cliente Shopify');

    return {
      channel: 'shopify',
      externalOrderId: id,
      orderNumber: String(rawObj.name || rawObj.order_number || id),
      buyerName,
      status,
      orderDate: String(rawObj.created_at || today).slice(0, 10),
      grossAmount: subtotalPrice || totalPrice,
      buyerShippingAmount: buyerShip,
      marketplaceFeeAmount: Number(rawObj.marketplace_fee || 0),
      paymentProcessingFee: Number(rawObj.gateway_fee || roundMoney(totalPrice * 0.0399)),
      sellerShippingCost: Number(rawObj.seller_shipping_cost || 0),
      subsidyOrDiscount: Number(rawObj.total_discounts || 0),
      taxWithheld: 0,
      items: lineItems.map((li) => ({
        externalProductId: String(li.product_id || ''),
        externalSku: String(li.sku || li.variant_id || ''),
        title: String(li.title || li.name || 'Item Shopify'),
        qty: Number(li.quantity || 1) || 1,
        unitPrice: Number(li.price || 0) || 0,
      })),
      source: 'webhook',
    };
  }

  // Generic / Normalized or direct channel webhook payload support
  const extId = String(rawObj.externalOrderId || rawObj.order_id || rawObj.order_sn || rawObj.id || '');
  if (!extId) return null;
  const itemsRaw = Array.isArray(rawObj.items)
    ? (rawObj.items as Array<Record<string, unknown>>)
    : Array.isArray(rawObj.order_items)
      ? (rawObj.order_items as Array<Record<string, unknown>>)
      : Array.isArray(rawObj.item_list)
        ? (rawObj.item_list as Array<Record<string, unknown>>)
        : [];

  const items: NormalizedMarketplaceItemInput[] = itemsRaw.map((it) => {
    const itemNested = (it.item || {}) as Record<string, unknown>;
    return {
      externalProductId: String(it.externalProductId || itemNested.id || it.item_id || it.product_id || ''),
      externalSku: String(
        it.externalSku || it.seller_sku || itemNested.seller_sku || it.model_sku || it.item_sku || it.sku || ''
      ),
      title: String(it.title || itemNested.title || it.item_name || it.product_name || 'Produto Marketplace'),
      qty: Number(it.qty || it.quantity || it.model_quantity_purchased || 1) || 1,
      unitPrice: Number(it.unitPrice || it.unit_price || it.sale_price || it.model_discounted_price || 0) || 0,
    };
  });

  const gross = Number(rawObj.grossAmount || rawObj.total_amount || rawObj.paid_amount || 0) ||
    items.reduce((acc, i) => acc + i.qty * i.unitPrice, 0);

  const rawStatus = String(rawObj.status || rawObj.order_status || 'pago').toLowerCase();
  let status: NormalizedMarketplaceOrderInput['status'] = 'pago';
  if (rawStatus.includes('cancel') || rawStatus === 'unpaid_cancelled') status = 'cancelado';
  else if (rawStatus.includes('return') || rawStatus.includes('devol')) status = 'devolvido';
  else if (rawStatus.includes('ship') || rawStatus.includes('env')) status = 'enviado';
  else if (rawStatus.includes('deliver') || rawStatus.includes('entreg') || rawStatus.includes('completed')) status = 'entregue';
  else if (rawStatus.includes('pend') || rawStatus === 'unpaid') status = 'pendente';

  return {
    channel,
    externalOrderId: extId,
    orderNumber: String(rawObj.orderNumber || rawObj.order_sn || extId),
    buyerName: String(rawObj.buyerName || rawObj.buyer_username || 'Cliente Marketplace'),
    buyerDocument: String(rawObj.buyerDocument || ''),
    status,
    orderDate: String(rawObj.orderDate || today).slice(0, 10),
    grossAmount: gross,
    buyerShippingAmount: Number(rawObj.buyerShippingAmount || rawObj.shipping_fee || 0) || 0,
    marketplaceFeeAmount: Number(rawObj.marketplaceFeeAmount || rawObj.commission_fee || 0) || 0,
    paymentProcessingFee: Number(rawObj.paymentProcessingFee || rawObj.service_fee || 0) || 0,
    sellerShippingCost: Number(rawObj.sellerShippingCost || rawObj.actual_shipping_fee || 0) || 0,
    subsidyOrDiscount: Number(rawObj.subsidyOrDiscount || rawObj.voucher_from_seller || 0) || 0,
    taxWithheld: Number(rawObj.taxWithheld || 0) || 0,
    items,
    source: 'webhook',
  };
}
