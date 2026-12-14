import crypto from 'node:crypto';
import type { SqliteErpStore } from './sqliteStore.ts';
import { getRedirectUri } from './oauthHelpers.ts';

export type PaymentProvider = 'mercadopago' | 'infinitepay' | 'maquininha_pos';

export interface StoreOrderItemInput {
  productId: string;
  qty: number;
}

export interface StoreCheckoutInput {
  items: StoreOrderItemInput[];
  customerName: string;
  customerPhone?: string;
  customerDocument?: string;
  customerEmail?: string;
  deliveryType?: 'retirada' | 'entrega';
  deliveryAddress?: string;
  notes?: string;
  provider: 'mercadopago' | 'infinitepay';
  method: 'pix' | 'checkout_web';
  installments?: number;
  source?: 'loja_online' | 'link_cobranca';
}

export interface PosPaymentInput {
  provider: 'infinitepay' | 'mercadopago' | 'maquininha_pos';
  method: 'pix' | 'debito' | 'credito';
  installments: number;
  cardBrand?: string;
  nsuCode?: string;
  customerName: string;
  grossAmount?: number;
  feeAmount?: number;
  saleId?: string;
  items?: StoreOrderItemInput[];
  notes?: string;
}

export function getPaymentGatewayEnvStatus(sqliteDb?: SqliteErpStore) {
  const mpToken = (process.env['MERCADOPAGO_ACCESS_TOKEN'] || '').trim();
  const mpWebhookSecret = (process.env['MERCADOPAGO_WEBHOOK_SECRET'] || '').trim();
  const infHandle = (process.env['INFINITEPAY_HANDLE'] || '').trim();
  const infApiKey = (process.env['INFINITEPAY_API_KEY'] || '').trim();

  const settings = sqliteDb?.getRecord('store_settings', 'main') || {};
  const gwCfg = (settings['paymentGatewayConfig'] || {}) as Record<string, unknown>;
  const handleLabel = infHandle || String(gwCfg['infinitePayHandleLabel'] || '').trim();

  return {
    mercadopago: {
      configured: Boolean(mpToken),
      webhookSecretConfigured: Boolean(mpWebhookSecret),
      webhookUrl: getRedirectUri('/api/webhooks/payments/mercadopago'),
      missingVars: mpToken ? [] : ['MERCADOPAGO_ACCESS_TOKEN'],
    },
    infinitepay: {
      configured: Boolean(infHandle),
      apiKeyConfigured: Boolean(infApiKey),
      handleLabel,
      webhookUrl: getRedirectUri('/api/webhooks/payments/infinitepay'),
      missingVars: infHandle ? [] : ['INFINITEPAY_HANDLE'],
    },
  };
}

function getFeePercentage(
  sqliteDb: SqliteErpStore,
  method: 'pix' | 'debito' | 'credito' | 'checkout_web',
  installments: number
): number {
  const settings = sqliteDb.getRecord('store_settings', 'main') || {};
  const cfg = (settings['paymentGatewayConfig'] || {}) as Record<string, unknown>;
  const pixPct = Number(cfg['pixFeePct'] ?? 0.99);
  const debitPct = Number(cfg['debitFeePct'] ?? 1.37);
  const creditCashPct = Number(cfg['creditCashFeePct'] ?? 3.15);
  const creditInstPct = Number(cfg['creditInstallmentFeePct'] ?? 5.39);

  if (method === 'pix') return Number.isFinite(pixPct) ? pixPct : 0.99;
  if (method === 'debito') return Number.isFinite(debitPct) ? debitPct : 1.37;
  if (method === 'credito' || method === 'checkout_web') {
    return installments > 1
      ? Number.isFinite(creditInstPct)
        ? creditInstPct
        : 5.39
      : Number.isFinite(creditCashPct)
        ? creditCashPct
        : 3.15;
  }
  return 0;
}

export async function createStoreOrderAndPayment(
  sqliteDb: SqliteErpStore,
  input: StoreCheckoutInput
): Promise<{
  transaction: Record<string, unknown>;
  gatewayMode: 'live' | 'awaiting_credentials';
  gatewayNotice?: string;
}> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Adicione ao menos 1 produto ao carrinho antes de finalizar.');
  }

  const normalizedItems: Array<{
    productId: string;
    sku: string;
    name: string;
    qty: number;
    unitPrice: number;
    total: number;
  }> = [];

  for (const rawItem of input.items) {
    const productId = String(rawItem.productId || '').trim();
    const qty = Math.max(1, Math.floor(Number(rawItem.qty) || 1));
    const prod = sqliteDb.getRecord('products', productId);
    if (!prod || prod['active'] === false) {
      throw new Error('Um dos produtos selecionados não está mais disponível no catálogo.');
    }
    const stockQty = Number(prod['stockQty'] || 0);
    if (stockQty < qty) {
      throw new Error(
        `Estoque insuficiente para "${String(prod['name'] || productId)}". Disponível: ${stockQty}.`
      );
    }
    const unitPrice = Math.max(0.01, Number(prod['salePrice'] || 0));
    normalizedItems.push({
      productId,
      sku: String(prod['sku'] || ''),
      name: String(prod['name'] || 'Produto'),
      qty,
      unitPrice,
      total: Number((unitPrice * qty).toFixed(2)),
    });
  }

  const grossAmount = Number(
    normalizedItems.reduce((sum, it) => sum + it.total, 0).toFixed(2)
  );
  const installments = Math.max(1, Math.min(12, Math.floor(Number(input.installments) || 1)));
  const feePct = getFeePercentage(sqliteDb, input.method, installments);
  const feeAmount = Number(((grossAmount * feePct) / 100).toFixed(2));
  const netAmount = Number((grossAmount - feeAmount).toFixed(2));

  const nowIso = new Date().toISOString();
  const txId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const orderNumber = `FC-${String(Date.now()).slice(-6)}`;
  const orderNsu = `fc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  let checkoutUrl = '';
  let pixQrCode = '';
  let pixQrCodeBase64 = '';
  let externalPaymentId = '';
  let invoiceSlug = '';
  let gatewayMode: 'live' | 'awaiting_credentials' = 'awaiting_credentials';
  let gatewayNotice = '';

  if (input.provider === 'mercadopago') {
    const mpToken = (process.env['MERCADOPAGO_ACCESS_TOKEN'] || '').trim();
    if (mpToken) {
      const notificationUrl = getRedirectUri('/api/webhooks/payments/mercadopago');
      if (input.method === 'pix') {
        const resp = await fetch('https://api.mercadopago.com/v1/payments', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mpToken}`,
            'Content-Type': 'application/json',
            'X-Idempotency-Key': orderNsu,
          },
          body: JSON.stringify({
            transaction_amount: grossAmount,
            description: `Pedido ${orderNumber} - Fase Certa Soluções Inteligentes`,
            payment_method_id: 'pix',
            external_reference: orderNsu,
            notification_url: notificationUrl,
            payer: {
              email:
                (input.customerEmail || '').trim() ||
                `cliente.${orderNumber.toLowerCase()}@fasecerta.local`,
              first_name: input.customerName.trim().split(' ')[0] || 'Cliente',
              last_name: input.customerName.trim().split(' ').slice(1).join(' ') || 'Loja',
              ...(input.customerDocument
                ? {
                    identification: {
                      type: input.customerDocument.replace(/\D/g, '').length > 11 ? 'CNPJ' : 'CPF',
                      number: input.customerDocument.replace(/\D/g, ''),
                    },
                  }
                : {}),
            },
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
          throw new Error(
            String(json['message'] || 'Mercado Pago recusou a criação do Pix.')
          );
        }
        externalPaymentId = String(json['id'] || '');
        const poi = (json['point_of_interaction'] || {}) as Record<string, unknown>;
        const txData = (poi['transaction_data'] || {}) as Record<string, unknown>;
        pixQrCode = String(txData['qr_code'] || '');
        pixQrCodeBase64 = String(txData['qr_code_base64'] || '');
        checkoutUrl = String(txData['ticket_url'] || '');
        gatewayMode = 'live';
      } else {
        const prefResp = await fetch('https://api.mercadopago.com/checkout/preferences', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mpToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            items: normalizedItems.map((it) => ({
              id: it.productId,
              title: it.name,
              quantity: it.qty,
              unit_price: it.unitPrice,
              currency_id: 'BRL',
            })),
            external_reference: orderNsu,
            notification_url: notificationUrl,
            back_urls: {
              success: getRedirectUri(`/?pedido=${encodeURIComponent(txId)}&pagamento=aprovado`),
              pending: getRedirectUri(`/?pedido=${encodeURIComponent(txId)}&pagamento=pendente`),
              failure: getRedirectUri(`/?pedido=${encodeURIComponent(txId)}&pagamento=falha`),
            },
            auto_return: 'approved',
          }),
        });
        const prefJson = (await prefResp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!prefResp.ok || !prefJson['init_point']) {
          throw new Error(
            String(prefJson['message'] || 'Falha ao gerar Checkout Pro do Mercado Pago.')
          );
        }
        externalPaymentId = String(prefJson['id'] || '');
        checkoutUrl = String(prefJson['init_point'] || '');
        gatewayMode = 'live';
      }
    } else {
      gatewayNotice =
        'MERCADOPAGO_ACCESS_TOKEN ainda não configurado em Settings > Secrets. Pedido registrado como aguardando confirmação na aba Pagamentos.';
    }
  } else if (input.provider === 'infinitepay') {
    const infHandle = (process.env['INFINITEPAY_HANDLE'] || '').trim().replace(/^@|\$/g, '');
    const infApiKey = (process.env['INFINITEPAY_API_KEY'] || '').trim();
    if (infHandle) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (infApiKey) {
        headers['X-Api-Key'] = infApiKey;
      }
      const resp = await fetch('https://api.checkout.infinitepay.io/links', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          handle: infHandle,
          order_nsu: orderNsu,
          redirect_url: getRedirectUri(`/?pedido=${encodeURIComponent(txId)}&pagamento=retorno`),
          webhook_url: getRedirectUri('/api/webhooks/payments/infinitepay'),
          items: normalizedItems.map((it) => ({
            quantity: it.qty,
            price: Math.round(it.unitPrice * 100),
            description: it.name,
          })),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || !json['url']) {
        throw new Error(
          String(json['message'] || json['error'] || 'InfinitePay não retornou link de pagamento.')
        );
      }
      checkoutUrl = String(json['url'] || '');
      invoiceSlug = String(json['slug'] || json['invoice_slug'] || '');
      gatewayMode = 'live';
    } else {
      gatewayNotice =
        'INFINITEPAY_HANDLE ainda não configurado em Settings > Secrets. Pedido registrado como aguardando recebimento via maquininha ou link.';
    }
  }

  const record: Record<string, unknown> = {
    id: txId,
    orderNumber,
    orderNsu,
    provider: input.provider,
    source: input.source || 'loja_online',
    method: input.method,
    installments,
    status: 'pendente',
    customerName: input.customerName.trim(),
    customerPhone: (input.customerPhone || '').trim(),
    customerDocument: (input.customerDocument || '').trim(),
    deliveryType: input.deliveryType || 'retirada',
    deliveryAddress: (input.deliveryAddress || '').trim(),
    notes: (input.notes || '').trim(),
    items: normalizedItems,
    grossAmount,
    feeAmount,
    netAmount,
    externalPaymentId,
    invoiceSlug,
    checkoutUrl,
    pixQrCode,
    pixQrCodeBase64,
    receiptUrl: '',
    saleId: '',
    stockDeducted: false,
    financialPosted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  sqliteDb.upsertRecord('payment_transactions', txId, record);

  return {
    transaction: record,
    gatewayMode,
    gatewayNotice: gatewayNotice || undefined,
  };
}

export function confirmPaymentTransaction(
  sqliteDb: SqliteErpStore,
  txId: string,
  opts?: {
    actorUid?: string;
    actorName?: string;
    externalPaymentId?: string;
    invoiceSlug?: string;
    receiptUrl?: string;
    nsuCode?: string;
    cardBrand?: string;
    paidAmount?: number;
    methodOverride?: 'pix' | 'credito' | 'debito' | 'checkout_web';
    installmentsOverride?: number;
  }
): {
  transaction: Record<string, unknown>;
  affectedProductIds: string[];
  alreadyConfirmed: boolean;
} {
  const affectedProductIds: string[] = [];

  const result = sqliteDb.withTransaction(() => {
    const existing = sqliteDb.getRecord('payment_transactions', txId);
    if (!existing) {
      throw new Error('Transação de pagamento não encontrada.');
    }
    if (existing['status'] === 'aprovado' && existing['stockDeducted'] && existing['financialPosted']) {
      return { transaction: existing, alreadyConfirmed: true };
    }

    const nowIso = new Date().toISOString();
    const todayDate = nowIso.slice(0, 10);
    const items = Array.isArray(existing['items'])
      ? (existing['items'] as Array<Record<string, unknown>>)
      : [];
    const grossAmount =
      typeof opts?.paidAmount === 'number' && opts.paidAmount > 0
        ? Number(opts.paidAmount.toFixed(2))
        : Number(existing['grossAmount'] || 0);
    const method = (opts?.methodOverride || existing['method'] || 'pix') as
      | 'pix'
      | 'credito'
      | 'debito'
      | 'checkout_web';
    const installments = opts?.installmentsOverride || Number(existing['installments'] || 1);
    const existingFee = Number(existing['feeAmount'] || 0);
    const feeAmount =
      existingFee > 0
        ? existingFee
        : Number(((grossAmount * getFeePercentage(sqliteDb, method, installments)) / 100).toFixed(2));
    const netAmount = Number((grossAmount - feeAmount).toFixed(2));

    let saleId = String(existing['saleId'] || '');

    // 1. Deduct stock atomically once
    if (!existing['stockDeducted']) {
      for (const item of items) {
        const productId = String(item['productId'] || '');
        const qty = Math.max(1, Number(item['qty'] || 1));
        if (!productId) continue;
        const prod = sqliteDb.getRecord('products', productId);
        if (prod) {
          const currentQty = Number(prod['stockQty'] || 0);
          sqliteDb.upsertRecord('products', productId, {
            ...prod,
            stockQty: Math.max(0, currentQty - qty),
            updatedAt: nowIso,
          });
          affectedProductIds.push(productId);
        }
      }
    }

    // 2. Create corresponding paid Sale record if none exists
    if (!saleId && items.length > 0) {
      saleId = `sale_pay_${txId}`;
      const providerLabel =
        existing['provider'] === 'infinitepay'
          ? 'InfinitePay'
          : existing['provider'] === 'mercadopago'
            ? 'Mercado Pago'
            : 'Maquininha';
      const methodLabel =
        method === 'pix'
          ? `Pix (${providerLabel})`
          : method === 'debito'
            ? `Débito (${providerLabel})`
            : `Crédito ${installments}x (${providerLabel})`;

      sqliteDb.upsertRecord('sales', saleId, {
        id: saleId,
        number: String(existing['orderNumber'] || txId),
        clientName: String(existing['customerName'] || 'Cliente Loja Online'),
        clientDocument: String(existing['customerDocument'] || ''),
        sellerUid: opts?.actorUid || 'loja_online',
        sellerName: opts?.actorName || 'Loja Online Fase Certa',
        items: items.map((it) => ({
          itemType: 'produto',
          productId: String(it['productId'] || ''),
          sku: String(it['sku'] || ''),
          name: String(it['name'] || ''),
          unit: 'UN',
          qty: Number(it['qty'] || 1),
          unitPrice: Number(it['unitPrice'] || 0),
          total: Number(it['total'] || 0),
        })),
        subtotal: grossAmount,
        discount: 0,
        total: grossAmount,
        flowType: 'direta',
        status: 'pago',
        paymentMethod: methodLabel,
        amountPaid: grossAmount,
        paidByUid: opts?.actorUid || 'gateway_webhook',
        paidAt: nowIso,
        nonFiscalReceiptNumber: `ONL-${String(existing['orderNumber'] || '').replace(/[^0-9]/g, '').slice(-5) || '001'}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // 3. Post gross income + gateway fee deduction in Financial cash_movements (idempotent)
    if (!existing['financialPosted']) {
      const movEntryId = `cm_pay_in_${txId}`;
      const providerName =
        existing['provider'] === 'infinitepay'
          ? 'InfinitePay'
          : existing['provider'] === 'mercadopago'
            ? 'Mercado Pago'
            : 'Maquininha';
      sqliteDb.upsertRecord('cash_movements', movEntryId, {
        id: movEntryId,
        type: 'entrada',
        category: existing['source'] === 'loja_online' ? 'Venda Loja Online' : `Venda ${providerName}`,
        description: `Pedido ${String(existing['orderNumber'] || txId)} · ${String(existing['customerName'] || 'Cliente')} (${providerName})`,
        amount: grossAmount,
        paymentMethod: `${providerName} · ${method.toUpperCase()}`,
        referenceId: txId,
        sessionDate: todayDate,
        createdByUid: opts?.actorUid || 'gateway_webhook',
        createdByName: opts?.actorName || providerName,
        createdAt: nowIso,
      });

      if (feeAmount > 0) {
        const movFeeId = `cm_pay_fee_${txId}`;
        sqliteDb.upsertRecord('cash_movements', movFeeId, {
          id: movFeeId,
          type: 'saida',
          category: `Taxas ${providerName}`,
          description: `Taxa operadora ${providerName} (${method.toUpperCase()}) ref. ${String(existing['orderNumber'] || txId)}`,
          amount: feeAmount,
          paymentMethod: providerName,
          referenceId: txId,
          sessionDate: todayDate,
          createdByUid: opts?.actorUid || 'gateway_webhook',
          createdByName: opts?.actorName || providerName,
          createdAt: nowIso,
        });
      }
    }

    const updated: Record<string, unknown> = {
      ...existing,
      status: 'aprovado',
      method,
      installments,
      grossAmount,
      feeAmount,
      netAmount,
      externalPaymentId: opts?.externalPaymentId || existing['externalPaymentId'] || '',
      invoiceSlug: opts?.invoiceSlug || existing['invoiceSlug'] || '',
      receiptUrl: opts?.receiptUrl || existing['receiptUrl'] || '',
      nsuCode: opts?.nsuCode || existing['nsuCode'] || '',
      cardBrand: opts?.cardBrand || existing['cardBrand'] || '',
      saleId,
      stockDeducted: true,
      financialPosted: true,
      paidAt: nowIso,
      updatedAt: nowIso,
    };

    sqliteDb.upsertRecord('payment_transactions', txId, updated);

    const logId = `log_pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    sqliteDb.upsertRecord('marketplace_sync_logs', logId, {
      id: logId,
      channel: 'sistema',
      direction: 'inbound',
      eventType: 'payment_confirmed',
      status: 'ok',
      summary: `Pagamento ${String(existing['orderNumber'] || txId)} aprovado (${String(existing['provider'])}). Estoque baixado (${affectedProductIds.length} SKU(s)) e financeiro lançado.`,
      referenceId: txId,
      createdAt: nowIso,
    });

    return { transaction: updated, alreadyConfirmed: false };
  });

  return {
    transaction: result.transaction,
    affectedProductIds,
    alreadyConfirmed: result.alreadyConfirmed,
  };
}

export function findTransactionByNsuOrExternal(
  sqliteDb: SqliteErpStore,
  opts: { orderNsu?: string; externalPaymentId?: string; txId?: string }
): Record<string, unknown> | null {
  if (opts.txId) {
    const direct = sqliteDb.getRecord('payment_transactions', opts.txId);
    if (direct) return direct;
  }
  const all = sqliteDb.listRecords('payment_transactions');
  for (const row of all) {
    const d = row.data;
    if (opts.orderNsu && String(d['orderNsu'] || '') === opts.orderNsu) return d;
    if (opts.externalPaymentId && String(d['externalPaymentId'] || '') === opts.externalPaymentId) {
      return d;
    }
  }
  return null;
}

export function verifyMercadoPagoPaymentWebhookSignature(params: {
  headers: Record<string, string | string[] | undefined>;
  dataId?: string;
}): boolean {
  const secret = (process.env['MERCADOPAGO_WEBHOOK_SECRET'] || '').trim();
  if (!secret) {
    // Allow fallback when no webhook secret is set, because handler always queries MP API directly
    return true;
  }
  const xSig = String(params.headers['x-signature'] || '');
  const xReqId = String(params.headers['x-request-id'] || '');
  if (!xSig) return false;
  let ts = '';
  let v1 = '';
  for (const part of xSig.split(',')) {
    const [k, v] = part.trim().split('=');
    if (k === 'ts') ts = v || '';
    if (k === 'v1') v1 = v || '';
  }
  if (!ts || !v1) return false;
  const manifest = `id:${params.dataId || ''};request-id:${xReqId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function checkTransactionWithGatewayApi(
  sqliteDb: SqliteErpStore,
  txId: string,
  actor?: { uid?: string; name?: string }
): Promise<{
  checked: boolean;
  approved: boolean;
  status: string;
  message: string;
  transaction: Record<string, unknown>;
  affectedProductIds: string[];
}> {
  const existing = sqliteDb.getRecord('payment_transactions', txId);
  if (!existing) {
    throw new Error('Transação não encontrada.');
  }
  if (existing['status'] === 'aprovado') {
    return {
      checked: true,
      approved: true,
      status: 'aprovado',
      message: 'Pagamento já está aprovado e conciliado.',
      transaction: existing,
      affectedProductIds: [],
    };
  }

  const provider = String(existing['provider'] || '');
  const orderNsu = String(existing['orderNsu'] || '');

  if (provider === 'mercadopago') {
    const mpToken = (process.env['MERCADOPAGO_ACCESS_TOKEN'] || '').trim();
    if (!mpToken) {
      return {
        checked: false,
        approved: false,
        status: String(existing['status'] || 'pendente'),
        message: 'Configure MERCADOPAGO_ACCESS_TOKEN em Settings > Secrets para consultar a API.',
        transaction: existing,
        affectedProductIds: [],
      };
    }

    let mpPayment: Record<string, unknown> | null = null;
    const extId = String(existing['externalPaymentId'] || '');
    if (extId && /^\d+$/.test(extId)) {
      const resp = await fetch(`https://api.mercadopago.com/v1/payments/${extId}`, {
        headers: { Authorization: `Bearer ${mpToken}` },
      });
      if (resp.ok) {
        mpPayment = (await resp.json()) as Record<string, unknown>;
      }
    }
    if (!mpPayment && orderNsu) {
      const searchResp = await fetch(
        `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(orderNsu)}&sort=date_created&criteria=desc`,
        { headers: { Authorization: `Bearer ${mpToken}` } }
      );
      if (searchResp.ok) {
        const searchJson = (await searchResp.json()) as {
          results?: Array<Record<string, unknown>>;
        };
        mpPayment = searchJson.results?.[0] || null;
      }
    }

    if (mpPayment && String(mpPayment['status'] || '') === 'approved') {
      const methodId = String(mpPayment['payment_type_id'] || '');
      const confirmed = confirmPaymentTransaction(sqliteDb, txId, {
        actorUid: actor?.uid,
        actorName: actor?.name,
        externalPaymentId: String(mpPayment['id'] || ''),
        paidAmount: Number(mpPayment['transaction_amount'] || existing['grossAmount'] || 0),
        methodOverride:
          methodId === 'bank_transfer'
            ? 'pix'
            : methodId === 'debit_card'
              ? 'debito'
              : 'credito',
        installmentsOverride: Number(mpPayment['installments'] || 1),
      });
      return {
        checked: true,
        approved: true,
        status: 'aprovado',
        message: 'Pagamento aprovado no Mercado Pago. Estoque baixado e financeiro lançado.',
        transaction: confirmed.transaction,
        affectedProductIds: confirmed.affectedProductIds,
      };
    }

    return {
      checked: true,
      approved: false,
      status: String(mpPayment?.['status'] || existing['status'] || 'pendente'),
      message: 'Pagamento ainda aguardando confirmação no Mercado Pago.',
      transaction: existing,
      affectedProductIds: [],
    };
  }

  if (provider === 'infinitepay') {
    const infHandle = (process.env['INFINITEPAY_HANDLE'] || '').trim().replace(/^@|\$/g, '');
    if (!infHandle) {
      return {
        checked: false,
        approved: false,
        status: String(existing['status'] || 'pendente'),
        message: 'Configure INFINITEPAY_HANDLE em Settings > Secrets para consultar a InfinitePay.',
        transaction: existing,
        affectedProductIds: [],
      };
    }
    const checkResp = await fetch('https://api.checkout.infinitepay.io/payment_check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: infHandle,
        order_nsu: orderNsu,
        slug: String(existing['invoiceSlug'] || ''),
        transaction_nsu: String(existing['nsuCode'] || ''),
      }),
    });
    const checkJson = (await checkResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (checkResp.ok && checkJson['paid'] === true) {
      const captureMethod = String(checkJson['capture_method'] || '').toLowerCase();
      const confirmed = confirmPaymentTransaction(sqliteDb, txId, {
        actorUid: actor?.uid,
        actorName: actor?.name,
        nsuCode: String(checkJson['transaction_nsu'] || ''),
        receiptUrl: String(checkJson['receipt_url'] || ''),
        paidAmount: Number(checkJson['paid_amount'] || 0)
          ? Number(checkJson['paid_amount']) / 100
          : undefined,
        methodOverride:
          captureMethod === 'pix'
            ? 'pix'
            : captureMethod === 'debit'
              ? 'debito'
              : 'credito',
        installmentsOverride: Number(checkJson['installments'] || 1),
      });
      return {
        checked: true,
        approved: true,
        status: 'aprovado',
        message: 'Pagamento confirmado na InfinitePay. Estoque baixado e financeiro lançado.',
        transaction: confirmed.transaction,
        affectedProductIds: confirmed.affectedProductIds,
      };
    }

    return {
      checked: true,
      approved: false,
      status: 'pendente',
      message: 'Pagamento ainda aguardando confirmação na InfinitePay.',
      transaction: existing,
      affectedProductIds: [],
    };
  }

  return {
    checked: false,
    approved: false,
    status: String(existing['status'] || 'pendente'),
    message: 'Transação de maquininha física aguardando conciliação.',
    transaction: existing,
    affectedProductIds: [],
  };
}

export function recordPosMachineSale(
  sqliteDb: SqliteErpStore,
  input: PosPaymentInput,
  actor?: { uid?: string; name?: string }
): {
  transaction: Record<string, unknown>;
  affectedProductIds: string[];
} {
  const itemsInput = Array.isArray(input.items) ? input.items : [];
  const normalizedItems: Array<{
    productId: string;
    sku: string;
    name: string;
    qty: number;
    unitPrice: number;
    total: number;
  }> = [];

  for (const rawItem of itemsInput) {
    const productId = String(rawItem.productId || '').trim();
    const qty = Math.max(1, Math.floor(Number(rawItem.qty) || 1));
    const prod = sqliteDb.getRecord('products', productId);
    if (!prod) continue;
    const unitPrice = Number(prod['salePrice'] || 0);
    normalizedItems.push({
      productId,
      sku: String(prod['sku'] || ''),
      name: String(prod['name'] || 'Produto'),
      qty,
      unitPrice,
      total: Number((unitPrice * qty).toFixed(2)),
    });
  }

  let linkedSale: Record<string, unknown> | null = null;
  if (input.saleId) {
    linkedSale = sqliteDb.getRecord('sales', input.saleId);
  }

  const computedGross =
    normalizedItems.length > 0
      ? normalizedItems.reduce((sum, it) => sum + it.total, 0)
      : linkedSale
        ? Number(linkedSale['total'] || 0)
        : Number(input.grossAmount || 0);

  const grossAmount = Number(
    (typeof input.grossAmount === 'number' && input.grossAmount > 0
      ? input.grossAmount
      : computedGross
    ).toFixed(2)
  );
  if (grossAmount <= 0) {
    throw new Error('Informe um valor bruto maior que zero ou selecione produtos da loja.');
  }

  const installments = Math.max(1, Math.min(18, Math.floor(Number(input.installments) || 1)));
  const feeAmount =
    typeof input.feeAmount === 'number' && input.feeAmount >= 0
      ? Number(input.feeAmount.toFixed(2))
      : Number(((grossAmount * getFeePercentage(sqliteDb, input.method, installments)) / 100).toFixed(2));
  const netAmount = Number((grossAmount - feeAmount).toFixed(2));

  const nowIso = new Date().toISOString();
  const txId = `pos_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const orderNumber = `POS-${String(Date.now()).slice(-6)}`;
  const orderNsu = (input.nsuCode || '').trim() || `pos_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const txRecord: Record<string, unknown> = {
    id: txId,
    orderNumber,
    orderNsu,
    provider: input.provider,
    source: 'maquininha_balcao',
    method: input.method,
    installments,
    cardBrand: (input.cardBrand || '').trim(),
    nsuCode: (input.nsuCode || '').trim(),
    status: 'pendente',
    customerName: (input.customerName || 'Cliente Balcão').trim(),
    notes: (input.notes || '').trim(),
    items: normalizedItems,
    grossAmount,
    feeAmount,
    netAmount,
    saleId: linkedSale ? String(linkedSale['id'] || '') : '',
    stockDeducted: Boolean(linkedSale), // If linked to an already separated sale, don't double-deduct
    financialPosted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  sqliteDb.upsertRecord('payment_transactions', txId, txRecord);

  if (linkedSale) {
    const providerLabel = input.provider === 'infinitepay' ? 'InfinitePay' : 'Mercado Pago Point';
    sqliteDb.upsertRecord('sales', String(linkedSale['id']), {
      ...linkedSale,
      status: 'pago',
      paymentMethod: `${providerLabel} · ${input.method.toUpperCase()}`,
      amountPaid: grossAmount,
      paidByUid: actor?.uid || '',
      paidAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const confirmed = confirmPaymentTransaction(sqliteDb, txId, {
    actorUid: actor?.uid,
    actorName: actor?.name,
    nsuCode: input.nsuCode,
    cardBrand: input.cardBrand,
    paidAmount: grossAmount,
    methodOverride: input.method,
    installmentsOverride: installments,
  });

  return {
    transaction: confirmed.transaction,
    affectedProductIds: confirmed.affectedProductIds,
  };
}
