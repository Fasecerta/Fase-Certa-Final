import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Link2,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Store,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  getApiAuthHeaders,
  notifyOperatorStoreChange,
} from '../lib/erpDb';
import { formatBRL, formatDateTime, todayIsoDate } from '../lib/format';
import {
  MarketplaceChannel,
  MarketplaceConnection,
  MarketplaceListing,
  MarketplaceOrder,
  MarketplaceSyncLog,
  Product,
} from '../types/erp';

interface ChannelRuntimeConfig {
  channel: MarketplaceChannel;
  label: string;
  configured: boolean;
  missingVars: string[];
  callbackPath: string;
  webhookPath: string;
  callbackUrl: string;
  webhookUrl: string;
  requiresShopDomain?: boolean;
  oauthConnected: boolean;
  shopName: string;
  shopDomain: string;
  sellerId: string;
  tokenUpdatedAt: string;
}

const CHANNEL_META: Record<
  MarketplaceChannel,
  { label: string; short: string; defaultFeePct: number; defaultShip: number }
> = {
  mercadolivre: { label: 'Mercado Livre', short: 'ML', defaultFeePct: 16, defaultShip: 21.9 },
  shopify: { label: 'Shopify', short: 'SHP', defaultFeePct: 3.99, defaultShip: 18.5 },
  shopee: { label: 'Shopee', short: 'SPE', defaultFeePct: 20, defaultShip: 8.0 },
  tiktok: { label: 'TikTok Shop', short: 'TTS', defaultFeePct: 8, defaultShip: 12.0 },
};

export function MarketplacesModule({
  products,
  connections,
  listings,
  orders,
  syncLogs,
  onToast,
}: {
  products: Product[];
  connections: MarketplaceConnection[];
  listings: MarketplaceListing[];
  orders: MarketplaceOrder[];
  syncLogs: MarketplaceSyncLog[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { hasPermission } = useAuth();
  const canManage =
    hasPermission('canManageStock') ||
    hasPermission('canAccessFinancial') ||
    hasPermission('canManageSettings');

  const [tab, setTab] = useState<'canais' | 'mapeamento' | 'pedidos' | 'logs'>('canais');
  const [channelConfigs, setChannelConfigs] = useState<ChannelRuntimeConfig[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [shopifyDomainInput, setShopifyDomainInput] = useState('');
  const [connectingChannel, setConnectingChannel] = useState<MarketplaceChannel | null>(null);
  const [syncingChannel, setSyncingChannel] = useState<MarketplaceChannel | null>(null);
  const [pushingAllStock, setPushingAllStock] = useState(false);

  // SKU Mapping form
  const [skuSearch, setSkuSearch] = useState('');
  const [listingChannelFilter, setListingChannelFilter] = useState<'all' | MarketplaceChannel>('all');
  const [mapForm, setMapForm] = useState({
    channel: 'mercadolivre' as MarketplaceChannel,
    productId: '',
    externalProductId: '',
    externalVariationId: '',
    externalSku: '',
    listingPrice: 0,
  });

  // Order ingestion / simulation modal
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderChannelFilter, setOrderChannelFilter] = useState<'all' | MarketplaceChannel>('all');
  const [selectedOrder, setSelectedOrder] = useState<MarketplaceOrder | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderForm, setOrderForm] = useState({
    channel: 'mercadolivre' as MarketplaceChannel,
    orderNumber: `MKT-${Date.now().toString().slice(-6)}`,
    buyerName: '',
    orderDate: todayIsoDate(),
    status: 'pago' as MarketplaceOrder['status'],
    productId: '',
    qty: 1,
    unitPrice: 0,
    buyerShippingAmount: 0,
    marketplaceFeeAmount: 0,
    paymentProcessingFee: 0,
    sellerShippingCost: 0,
    taxWithheld: 0,
  });

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPopupPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const fetchChannelConfigs = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/marketplaces/config', { headers, cache: 'no-store' });
      if (!resp.ok) return;
      const json = (await resp.json()) as { channels?: ChannelRuntimeConfig[] };
      if (Array.isArray(json.channels)) {
        setChannelConfigs(json.channels);
        const shopifyCfg = json.channels.find((c) => c.channel === 'shopify');
        if (shopifyCfg?.shopDomain && !shopifyDomainInput) {
          setShopifyDomainInput(shopifyCfg.shopDomain);
        }
      }
    } catch {
      // ignore transient fetch errors
    } finally {
      setLoadingConfig(false);
    }
  }, [shopifyDomainInput]);

  useEffect(() => {
    void fetchChannelConfigs();
  }, [fetchChannelConfigs]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; channel?: string; error?: string } | undefined;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setConnectingChannel(null);
        onToast('success', `${CHANNEL_META[data.channel as MarketplaceChannel]?.label || 'Marketplace'} conectado com sucesso.`);
        notifyOperatorStoreChange();
        void fetchChannelConfigs();
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setConnectingChannel(null);
        onToast('error', data.error || 'Falha ao autorizar aplicativo do marketplace.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [fetchChannelConfigs, onToast]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('success', `${label} copiado para a área de transferência.`);
    } catch {
      onToast('error', 'Não foi possível copiar automaticamente.');
    }
  };

  const handleConnectOAuth = async (channel: MarketplaceChannel) => {
    if (!canManage) return;
    setConnectingChannel(channel);
    try {
      const headers = await getApiAuthHeaders();
      const query =
        channel === 'shopify'
          ? `?shopDomain=${encodeURIComponent(shopifyDomainInput.trim())}`
          : '';
      const resp = await fetch(`/api/marketplaces/${channel}/oauth/url${query}`, {
        headers,
        credentials: 'include',
      });
      const json = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok || !json.url) {
        throw new Error(json.error || 'Não foi possível iniciar o fluxo OAuth.');
      }

      const popup = window.open(json.url, `oauth_${channel}`, 'width=640,height=720');
      if (!popup) {
        setConnectingChannel(null);
        onToast('error', 'Permita pop-ups no navegador para concluir a autorização.');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setConnectingChannel(null);
        await fetchChannelConfigs();
        notifyOperatorStoreChange();
      }, 500);
    } catch (err) {
      setConnectingChannel(null);
      onToast('error', err instanceof Error ? err.message : 'Erro ao conectar marketplace.');
    }
  };

  const handleDisconnect = async (channel: MarketplaceChannel) => {
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/marketplaces/${channel}/disconnect`, {
        method: 'POST',
        headers,
      });
      if (!resp.ok) throw new Error('Falha ao desconectar canal.');
      onToast('success', `${CHANNEL_META[channel].label} desconectado.`);
      notifyOperatorStoreChange();
      await fetchChannelConfigs();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao desconectar.');
    }
  };

  const handleSyncOrders = async (channel: MarketplaceChannel) => {
    setSyncingChannel(channel);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/marketplaces/${channel}/sync-orders`, {
        method: 'POST',
        headers,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        importedCount?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Erro ao sincronizar pedidos.');
      notifyOperatorStoreChange();
      onToast(
        'success',
        json.message || `${json.importedCount || 0} pedido(s) sincronizado(s) com sucesso.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro na sincronização.');
    } finally {
      setSyncingChannel(null);
    }
  };

  const handlePushAllStock = async () => {
    setPushingAllStock(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/marketplaces/stock/push', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        pushed?: number;
        remoteApiSynced?: number;
        errors?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Erro ao enviar saldo.');
      notifyOperatorStoreChange();
      if (json.errors && json.errors.length > 0) {
        onToast('error', json.errors[0]);
      } else {
        onToast(
          'success',
          `Saldo avaliado em ${json.pushed || 0} anúncio(s) (${json.remoteApiSynced || 0} atualizado(s) via API).`
        );
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao sincronizar estoque.');
    } finally {
      setPushingAllStock(false);
    }
  };

  const handleCreateMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = products.find((p) => p.id === mapForm.productId);
    if (!product) {
      onToast('error', 'Selecione um produto interno do estoque.');
      return;
    }
    const id = `${mapForm.channel}__${product.id}`;
    try {
      await erpSetDoc(erpDoc('marketplace_listings', id), {
        id,
        channel: mapForm.channel,
        productId: product.id,
        productName: product.name,
        internalSku: product.sku,
        externalProductId: mapForm.externalProductId.trim() || product.sku,
        externalVariationId: mapForm.externalVariationId.trim(),
        externalSku: mapForm.externalSku.trim() || product.sku,
        externalTitle: product.name,
        listingPrice: Number(mapForm.listingPrice) || product.salePrice,
        syncStockEnabled: true,
        lastSyncedStock: product.stockQty,
        lastSyncStatus: 'vinculado',
        createdAt: erpServerTimestamp(),
        updatedAt: erpServerTimestamp(),
      });
      setMapForm({
        channel: mapForm.channel,
        productId: '',
        externalProductId: '',
        externalVariationId: '',
        externalSku: '',
        listingPrice: 0,
      });
      onToast('success', `SKU ${product.sku} vinculado ao ${CHANNEL_META[mapForm.channel].label}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao vincular SKU.');
    }
  };

  const handleToggleListingSync = async (listing: MarketplaceListing) => {
    try {
      await erpSetDoc(
        erpDoc('marketplace_listings', listing.id),
        {
          syncStockEnabled: !listing.syncStockEnabled,
          updatedAt: erpServerTimestamp(),
        },
        { merge: true }
      );
      onToast(
        'success',
        !listing.syncStockEnabled
          ? 'Sincronização automática ativada para este anúncio.'
          : 'Sincronização automática pausada para este anúncio.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar anúncio.');
    }
  };

  const handleDeleteListing = async (listing: MarketplaceListing) => {
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/commit', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ops: [{ type: 'delete', collection: 'marketplace_listings', id: listing.id }],
        }),
      });
      if (!resp.ok) throw new Error('Falha ao remover vínculo.');
      notifyOperatorStoreChange();
      onToast('success', 'Vínculo de SKU removido.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao remover vínculo.');
    }
  };

  const openOrderModalWithDefaults = (channel: MarketplaceChannel) => {
    const firstProd = products.find((p) => p.active && p.stockQty > 0) || products[0];
    const unitPrice = firstProd ? firstProd.salePrice : 150;
    const meta = CHANNEL_META[channel];
    const fee = Math.round(unitPrice * (meta.defaultFeePct / 100) * 100) / 100;
    setOrderForm({
      channel,
      orderNumber: `${meta.short}-${Date.now().toString().slice(-6)}`,
      buyerName: `Cliente ${meta.label}`,
      orderDate: todayIsoDate(),
      status: 'pago',
      productId: firstProd?.id || '',
      qty: 1,
      unitPrice,
      buyerShippingAmount: 0,
      marketplaceFeeAmount: fee,
      paymentProcessingFee: channel === 'shopify' ? Math.round(unitPrice * 0.015 * 100) / 100 : 0,
      sellerShippingCost: meta.defaultShip,
      taxWithheld: 0,
    });
    setShowOrderModal(true);
  };

  const handleSelectOrderProduct = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const qty = Math.max(1, orderForm.qty);
    const unitPrice = prod ? prod.salePrice : orderForm.unitPrice;
    const gross = unitPrice * qty;
    const pct = CHANNEL_META[orderForm.channel].defaultFeePct;
    setOrderForm((prev) => ({
      ...prev,
      productId,
      unitPrice,
      marketplaceFeeAmount: Math.round(gross * (pct / 100) * 100) / 100,
    }));
  };

  const handleSubmitOrderIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === orderForm.productId);
    if (!prod) {
      onToast('error', 'Selecione um produto cadastrado para baixar do estoque.');
      return;
    }
    setSubmittingOrder(true);
    try {
      const headers = await getApiAuthHeaders();
      const grossAmount = Math.round(orderForm.unitPrice * orderForm.qty * 100) / 100;
      const resp = await fetch('/api/marketplaces/orders/ingest', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: orderForm.channel,
          externalOrderId: orderForm.orderNumber,
          orderNumber: orderForm.orderNumber,
          buyerName: orderForm.buyerName || `Cliente ${CHANNEL_META[orderForm.channel].label}`,
          status: orderForm.status,
          orderDate: orderForm.orderDate,
          grossAmount,
          buyerShippingAmount: Number(orderForm.buyerShippingAmount) || 0,
          marketplaceFeeAmount: Number(orderForm.marketplaceFeeAmount) || 0,
          paymentProcessingFee: Number(orderForm.paymentProcessingFee) || 0,
          sellerShippingCost: Number(orderForm.sellerShippingCost) || 0,
          subsidyOrDiscount: 0,
          taxWithheld: Number(orderForm.taxWithheld) || 0,
          source: 'manual_import',
          items: [
            {
              externalProductId: prod.sku,
              externalSku: prod.sku,
              title: prod.name,
              qty: Number(orderForm.qty) || 1,
              unitPrice: Number(orderForm.unitPrice) || 0,
            },
          ],
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        stockDeductedNow?: boolean;
        netPayoutAmount?: number;
      };
      if (!resp.ok) throw new Error(json.error || 'Falha ao importar venda.');
      setShowOrderModal(false);
      notifyOperatorStoreChange();
      onToast(
        'success',
        `Venda #${orderForm.orderNumber} contabilizada! Estoque atualizado e líquido de ${formatBRL(json.netPayoutAmount || 0)} lançado no Financeiro.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao processar pedido.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleReconcileOrder = async (order: MarketplaceOrder) => {
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/marketplaces/orders/${encodeURIComponent(order.id)}/reconcile`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ payoutStatus: 'conciliado' }),
      });
      if (!resp.ok) throw new Error('Falha ao conciliar repasse.');
      notifyOperatorStoreChange();
      setSelectedOrder((prev) => (prev && prev.id === order.id ? { ...prev, payoutStatus: 'conciliado' } : prev));
      onToast('success', `Repasse do pedido #${order.orderNumber} marcado como conciliado.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao conciliar.');
    }
  };

  const kpis = useMemo(() => {
    const validOrders = orders.filter((o) => o.status !== 'cancelado' && o.status !== 'devolvido');
    const gross = validOrders.reduce((acc, o) => acc + (o.grossAmount || 0), 0);
    const fees = validOrders.reduce(
      (acc, o) => acc + (o.marketplaceFeeAmount || 0) + (o.paymentProcessingFee || 0) + (o.taxWithheld || 0),
      0
    );
    const shipping = validOrders.reduce((acc, o) => acc + (o.sellerShippingCost || 0), 0);
    const net = validOrders.reduce((acc, o) => acc + (o.netPayoutAmount || 0), 0);
    const margin = validOrders.reduce((acc, o) => acc + (o.contributionMargin || 0), 0);
    return { count: validOrders.length, gross, fees, shipping, net, margin };
  }, [orders]);

  const filteredListings = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    return listings.filter((l) => {
      if (listingChannelFilter !== 'all' && l.channel !== listingChannelFilter) return false;
      if (!q) return true;
      return (
        l.productName.toLowerCase().includes(q) ||
        l.internalSku.toLowerCase().includes(q) ||
        l.externalSku.toLowerCase().includes(q) ||
        l.externalProductId.toLowerCase().includes(q)
      );
    });
  }, [listings, skuSearch, listingChannelFilter]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderChannelFilter !== 'all' && o.channel !== orderChannelFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        o.channelLabel.toLowerCase().includes(q)
      );
    });
  }, [orders, orderSearch, orderChannelFilter]);

  return (
    <div className="space-y-6">
      {/* Cabeçalho de Ações e KPIs Consolidados */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl">
          {[
            { id: 'canais', label: 'Canais & APIs', icon: Store },
            { id: 'mapeamento', label: `Vínculo de SKUs (${listings.length})`, icon: Link2 },
            { id: 'pedidos', label: `Pedidos & Contabilidade (${orders.length})`, icon: ShoppingBag },
            { id: 'logs', label: 'Monitor Tempo Real', icon: Activity },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  tab === t.id ? 'bg-navy-900 text-white' : 'text-slate-700 hover:text-navy-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openOrderModalWithDefaults('mercadolivre')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 text-xs font-bold whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Importar Venda / Testar Baixa
          </button>
          <button
            type="button"
            onClick={handlePushAllStock}
            disabled={pushingAllStock}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pushingAllStock ? 'animate-spin' : ''}`} />
            {pushingAllStock ? 'Sincronizando...' : 'Sincronizar Estoque nos Canais'}
          </button>
        </div>
      </div>

      {/* Faixa de Resumo Contábil Omnichannel */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Venda Bruta Canais</span>
          <p className="text-lg font-mono font-bold text-navy-900 mt-1 tabular-nums">
            {formatBRL(kpis.gross)}
          </p>
          <span className="text-[11px] text-slate-500">{kpis.count} pedido(s) ativo(s)</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Comissões & Taxas</span>
          <p className="text-lg font-mono font-bold text-red-700 mt-1 tabular-nums">
            - {formatBRL(kpis.fees)}
          </p>
          <span className="text-[11px] text-slate-500">
            {kpis.gross > 0 ? `${((kpis.fees / kpis.gross) * 100).toFixed(1)}% sobre bruto` : '0% sobre bruto'}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Fretes do Lojista</span>
          <p className="text-lg font-mono font-bold text-amber-700 mt-1 tabular-nums">
            - {formatBRL(kpis.shipping)}
          </p>
          <span className="text-[11px] text-slate-500">Coleta / Envios / Subsídio</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Repasse Líquido</span>
          <p className="text-lg font-mono font-bold text-emerald-700 mt-1 tabular-nums">
            {formatBRL(kpis.net)}
          </p>
          <span className="text-[11px] text-slate-500">Lançado no Financeiro</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <span className="text-xs text-slate-500">Lucro Líquido (após CMV)</span>
          <p className="text-lg font-mono font-bold text-navy-900 mt-1 tabular-nums">
            {formatBRL(kpis.margin)}
          </p>
          <span className="text-[11px] text-slate-500">Margem real descontando custo</span>
        </div>
      </div>

      {/* TAB 1: CANAIS & APIs */}
      {tab === 'canais' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {(['mercadolivre', 'shopify', 'shopee', 'tiktok'] as MarketplaceChannel[]).map((ch) => {
            const cfg = channelConfigs.find((c) => c.channel === ch);
            const conn = connections.find((c) => c.channel === ch);
            const isConnected = Boolean(cfg?.oauthConnected || conn?.status === 'conectado');
            const channelOrdersCount = orders.filter((o) => o.channel === ch).length;
            const channelListingsCount = listings.filter((l) => l.channel === ch).length;
            const meta = CHANNEL_META[ch];
            const webhookUrl = cfg?.webhookUrl || `${window.location.origin}/api/webhooks/${ch}`;
            const callbackUrl = cfg?.callbackUrl || `${window.location.origin}/auth/callback/${ch}`;

            return (
              <div key={ch} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-navy-900">{meta.label}</h3>
                      {isConnected ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Conectado
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-slate-500">
                          Aguardando OAuth / Webhook
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {cfg?.shopName || conn?.shopName || 'Conta não vinculada'} · {channelListingsCount} SKU(s) · {channelOrdersCount} pedido(s)
                    </p>
                  </div>

                  {isConnected ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSyncOrders(ch)}
                        disabled={syncingChannel === ch}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingChannel === ch ? 'animate-spin' : ''}`} />
                        Puxar Pedidos
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDisconnect(ch)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-red-700 text-xs font-semibold"
                        title="Desconectar OAuth"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleConnectOAuth(ch)}
                      disabled={connectingChannel === ch || (cfg ? !cfg.configured : false)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold whitespace-nowrap disabled:opacity-50"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {connectingChannel === ch ? 'Autorizando...' : 'Conectar OAuth'}
                    </button>
                  )}
                </div>

                {ch === 'shopify' && !isConnected && (
                  <div className="text-xs space-y-1">
                    <label className="font-semibold text-slate-700 block">
                      Domínio da loja Shopify
                    </label>
                    <input
                      value={shopifyDomainInput}
                      onChange={(e) => setShopifyDomainInput(e.target.value)}
                      placeholder="minhaloja.myshopify.com"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                    />
                  </div>
                )}

                <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 shrink-0">Callback OAuth:</span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <code className="font-mono text-[11px] text-slate-700 truncate bg-slate-50 px-2 py-1 rounded border border-slate-200">
                        {callbackUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(callbackUrl, 'URL de Callback OAuth')}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 shrink-0"
                        title="Copiar Callback URL"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 shrink-0">Webhook Tempo Real:</span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <code className="font-mono text-[11px] text-slate-700 truncate bg-slate-50 px-2 py-1 rounded border border-slate-200">
                        {webhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(webhookUrl, 'URL de Webhook')}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 shrink-0"
                        title="Copiar Webhook URL"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {cfg && !cfg.configured && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Configure em <strong>Settings &gt; Secrets</strong>: {cfg.missingVars.join(', ')}
                    </p>
                  )}

                  {!loadingConfig && conn?.lastSyncAt && (
                    <p className="text-[11px] text-slate-500">
                      Última sincronização: {formatDateTime(conn.lastSyncAt)}
                    </p>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Baixa automática de estoque e lançamento DRE ativos
                  </span>
                  <button
                    type="button"
                    onClick={() => openOrderModalWithDefaults(ch)}
                    className="font-semibold text-navy-900 hover:underline whitespace-nowrap"
                  >
                    + Lançar / Testar venda {meta.short}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: MAPEAMENTO DE SKUS */}
      {tab === 'mapeamento' && (
        <div className="space-y-5">
          {canManage && (
            <form
              onSubmit={handleCreateMapping}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-navy-900">
                  Vincular Produto do Estoque a Anúncio de Marketplace
                </h3>
                <span className="text-slate-500">
                  Pedidos recebidos com SKU ou EAN igual vinculam automaticamente
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
                <select
                  value={mapForm.channel}
                  onChange={(e) => setMapForm((f) => ({ ...f, channel: e.target.value as MarketplaceChannel }))}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="mercadolivre">Mercado Livre</option>
                  <option value="shopify">Shopify</option>
                  <option value="shopee">Shopee</option>
                  <option value="tiktok">TikTok Shop</option>
                </select>

                <select
                  required
                  value={mapForm.productId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const p = products.find((item) => item.id === pid);
                    setMapForm((f) => ({
                      ...f,
                      productId: pid,
                      externalSku: p?.sku || f.externalSku,
                      listingPrice: p?.salePrice || f.listingPrice,
                    }));
                  }}
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Selecione o produto no VoltStore...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.sku}] {p.name} (Saldo: {p.stockQty})
                    </option>
                  ))}
                </select>

                <input
                  required
                  value={mapForm.externalProductId}
                  onChange={(e) => setMapForm((f) => ({ ...f, externalProductId: e.target.value }))}
                  placeholder="ID do Anúncio (ex: MLB12345)"
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />

                <input
                  value={mapForm.externalVariationId}
                  onChange={(e) => setMapForm((f) => ({ ...f, externalVariationId: e.target.value }))}
                  placeholder="ID Variação / Inv. Item"
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />

                <input
                  required
                  value={mapForm.externalSku}
                  onChange={(e) => setMapForm((f) => ({ ...f, externalSku: e.target.value }))}
                  placeholder="SKU no Canal"
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-navy-900 text-white font-bold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Salvar Vínculo de Estoque
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="Buscar por SKU interno, SKU do canal, ID do anúncio ou produto..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {(['all', 'mercadolivre', 'shopify', 'shopee', 'tiktok'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setListingChannelFilter(ch)}
                    className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap ${
                      listingChannelFilter === ch ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {ch === 'all' ? 'Todos' : CHANNEL_META[ch].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy-900 text-white">
                    <th className="py-2.5 px-4">Canal</th>
                    <th className="py-2.5 px-4">Produto VoltStore</th>
                    <th className="py-2.5 px-4">SKU Interno</th>
                    <th className="py-2.5 px-4">ID Anúncio / SKU Canal</th>
                    <th className="py-2.5 px-4 text-right">Saldo Local</th>
                    <th className="py-2.5 px-4 text-right">Último Envio</th>
                    <th className="py-2.5 px-4">Sync Auto</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredListings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Nenhum vínculo de SKU cadastrado ainda. Vincule acima ou importe um pedido com o mesmo SKU do estoque.
                      </td>
                    </tr>
                  ) : (
                    filteredListings.map((l) => {
                      const prod = products.find((p) => p.id === l.productId);
                      return (
                        <tr key={l.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-semibold text-navy-900">
                            {CHANNEL_META[l.channel]?.label || l.channel}
                          </td>
                          <td className="py-2.5 px-4">{prod?.name || l.productName}</td>
                          <td className="py-2.5 px-4 font-mono">{prod?.sku || l.internalSku}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-600">
                            {l.externalProductId} · {l.externalSku}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">
                            {prod ? prod.stockQty : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                            {l.lastSyncedStock ?? '—'} · {l.lastSyncStatus || 'pendente'}
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => void handleToggleListingSync(l)}
                              className={`px-2.5 py-1 rounded-md font-semibold ${
                                l.syncStockEnabled
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {l.syncStockEnabled ? 'Ativo' : 'Pausado'}
                            </button>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteListing(l)}
                              className="p-1.5 text-slate-400 hover:text-red-600"
                              title="Remover vínculo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PEDIDOS & CONTABILIZAÇÃO */}
      {tab === 'pedidos' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Buscar por número do pedido, comprador ou canal..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {(['all', 'mercadolivre', 'shopify', 'shopee', 'tiktok'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setOrderChannelFilter(ch)}
                    className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap ${
                      orderChannelFilter === ch ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {ch === 'all' ? 'Todos' : CHANNEL_META[ch].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy-900 text-white">
                    <th className="py-2.5 px-4">Canal / Pedido</th>
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Estoque</th>
                    <th className="py-2.5 px-4 text-right">Bruto</th>
                    <th className="py-2.5 px-4 text-right">Taxas Canal</th>
                    <th className="py-2.5 px-4 text-right">Frete Lojista</th>
                    <th className="py-2.5 px-4 text-right">Repasse Líquido</th>
                    <th className="py-2.5 px-4 text-right">Margem (após CMV)</th>
                    <th className="py-2.5 px-4">Repasse</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Nenhum pedido de marketplace registrado. Conecte um canal ou importe uma venda para visualizar a conciliação contábil.
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((o) => {
                      const totalFees =
                        (o.marketplaceFeeAmount || 0) + (o.paymentProcessingFee || 0) + (o.taxWithheld || 0);
                      return (
                        <tr
                          key={o.id}
                          onClick={() => setSelectedOrder(o)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2.5 px-4">
                            <p className="font-bold text-navy-900">
                              {o.channelLabel} · #{o.orderNumber}
                            </p>
                            <p className="text-[11px] text-slate-500">{o.buyerName}</p>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-600">{o.orderDate}</td>
                          <td className="py-2.5 px-4">
                            {o.stockRestored ? (
                              <span className="text-amber-700 font-semibold">Estornado</span>
                            ) : o.stockDeducted ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <PackageCheck className="w-3.5 h-3.5" />
                                Baixado
                              </span>
                            ) : (
                              <span className="text-slate-500">Pendente</span>
                            )}
                            {o.unmatchedSkus && o.unmatchedSkus.length > 0 && (
                              <p className="text-[11px] text-red-600">
                                SKU sem vínculo: {o.unmatchedSkus.join(', ')}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatBRL(o.grossAmount)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                            - {formatBRL(totalFees)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">
                            - {formatBRL(o.sellerShippingCost)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">
                            {formatBRL(o.netPayoutAmount)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-navy-900">
                            {formatBRL(o.contributionMargin)}
                          </td>
                          <td className="py-2.5 px-4" onClick={(e) => e.stopPropagation()}>
                            {o.payoutStatus === 'conciliado' ? (
                              <span className="text-emerald-700 font-semibold">Conciliado</span>
                            ) : o.payoutStatus === 'estornado' ? (
                              <span className="text-red-700 font-semibold">Estornado</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleReconcileOrder(o)}
                                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-navy-900 hover:text-white text-navy-900 font-semibold transition-colors"
                              >
                                Conciliar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedOrder && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h4 className="text-sm font-bold text-navy-900">
                    Detalhamento Contábil · {selectedOrder.channelLabel} #{selectedOrder.orderNumber}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Comprador: {selectedOrder.buyerName} · Data: {selectedOrder.orderDate} · Status: {selectedOrder.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="text-xs font-semibold text-slate-500 hover:text-navy-900"
                >
                  Fechar detalhes
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">Receita Produtos</span>
                  <strong className="font-mono text-navy-900 tabular-nums">
                    {formatBRL(selectedOrder.grossAmount)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">Comissão + Taxas</span>
                  <strong className="font-mono text-red-700 tabular-nums">
                    - {formatBRL(selectedOrder.marketplaceFeeAmount + selectedOrder.paymentProcessingFee)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">Frete Lojista</span>
                  <strong className="font-mono text-amber-700 tabular-nums">
                    - {formatBRL(selectedOrder.sellerShippingCost)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">Repasse Líquido</span>
                  <strong className="font-mono text-emerald-700 tabular-nums">
                    {formatBRL(selectedOrder.netPayoutAmount)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">CMV (Custo Estoque)</span>
                  <strong className="font-mono text-slate-800 tabular-nums">
                    - {formatBRL(selectedOrder.cogsCost)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">Lucro Contribuição</span>
                  <strong className="font-mono text-navy-900 tabular-nums">
                    {formatBRL(selectedOrder.contributionMargin)}
                  </strong>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3">Item</th>
                      <th className="py-2 px-3">SKU Canal / Interno</th>
                      <th className="py-2 px-3 text-right">Qtd</th>
                      <th className="py-2 px-3 text-right">Unitário</th>
                      <th className="py-2 px-3 text-right">Custo Unit.</th>
                      <th className="py-2 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedOrder.items.map((it, idx) => (
                      <tr key={`${it.externalSku}_${idx}`}>
                        <td className="py-2 px-3 font-medium">{it.title}</td>
                        <td className="py-2 px-3 font-mono text-slate-600">
                          {it.externalSku} {it.matchedSku ? `→ ${it.matchedSku}` : '(sem vínculo)'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{it.qty}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatBRL(it.unitPrice)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatBRL(it.unitCost)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                          {formatBRL(it.totalPrice)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: MONITOR DE LOGS EM TEMPO REAL */}
      {tab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-bold text-navy-900">
              Histórico de Webhooks, Baixas de Estoque e Lançamentos Contábeis
            </h3>
            <span className="text-xs text-slate-500">{syncLogs.length} evento(s) recente(s)</span>
          </div>
          <div className="divide-y divide-slate-100">
            {syncLogs.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhum evento de sincronização registrado ainda.
              </p>
            ) : (
              syncLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                  <div className="flex items-start gap-3">
                    {log.direction === 'inbound' ? (
                      <ArrowDownLeft className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4 text-navy-900 mt-0.5 shrink-0" />
                    )}
                    <div>
                      <p className="font-semibold text-navy-900">
                        {CHANNEL_META[log.channel as MarketplaceChannel]?.label || log.channel} · {log.eventType}
                      </p>
                      <p className="text-slate-600 mt-0.5">{log.summary}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`font-semibold ${
                        log.status === 'ok'
                          ? 'text-emerald-700'
                          : log.status === 'warning'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {log.status === 'ok' ? 'Concluído' : log.status === 'warning' ? 'Atenção' : 'Erro'}
                    </span>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {formatDateTime(log.createdAt)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* MODAL IMPORTAR VENDA / SIMULAR WEBHOOK */}
      {showOrderModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-navy-900">
                  Importar Venda de Marketplace (Baixa Real + Contábil)
                </h3>
                <p className="text-xs text-slate-500">
                  Deduz o saldo do estoque, atualiza outros canais e contabiliza taxas e frete no Financeiro.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                className="text-xs font-semibold text-slate-500 hover:text-navy-900"
              >
                Fechar
              </button>
            </div>

            <form onSubmit={handleSubmitOrderIngest} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Canal</label>
                  <select
                    value={orderForm.channel}
                    onChange={(e) => {
                      const ch = e.target.value as MarketplaceChannel;
                      const gross = orderForm.unitPrice * orderForm.qty;
                      setOrderForm((f) => ({
                        ...f,
                        channel: ch,
                        marketplaceFeeAmount: Math.round(gross * (CHANNEL_META[ch].defaultFeePct / 100) * 100) / 100,
                        sellerShippingCost: CHANNEL_META[ch].defaultShip,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    <option value="mercadolivre">Mercado Livre</option>
                    <option value="shopify">Shopify</option>
                    <option value="shopee">Shopee</option>
                    <option value="tiktok">TikTok Shop</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Nº Pedido Canal</label>
                  <input
                    required
                    value={orderForm.orderNumber}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderNumber: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Status</label>
                  <select
                    value={orderForm.status}
                    onChange={(e) =>
                      setOrderForm((f) => ({ ...f, status: e.target.value as MarketplaceOrder['status'] }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="pago">Pago (Baixar estoque)</option>
                    <option value="enviado">Enviado (Baixar estoque)</option>
                    <option value="entregue">Entregue (Liberar repasse)</option>
                    <option value="cancelado">Cancelado (Estornar)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700 block mb-1">Produto (Estoque VoltStore)</label>
                  <select
                    required
                    value={orderForm.productId}
                    onChange={(e) => handleSelectOrderProduct(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Selecione o produto...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.sku}] {p.name} (Disp: {p.stockQty} un.)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Quantidade</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={orderForm.qty}
                    onChange={(e) => {
                      const q = Math.max(1, Number(e.target.value) || 1);
                      const gross = orderForm.unitPrice * q;
                      setOrderForm((f) => ({
                        ...f,
                        qty: q,
                        marketplaceFeeAmount:
                          Math.round(gross * (CHANNEL_META[f.channel].defaultFeePct / 100) * 100) / 100,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Preço Unit. (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderForm.unitPrice}
                    onChange={(e) => setOrderForm((f) => ({ ...f, unitPrice: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Comissão Canal (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderForm.marketplaceFeeAmount}
                    onChange={(e) =>
                      setOrderForm((f) => ({ ...f, marketplaceFeeAmount: Number(e.target.value) || 0 }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Taxa Gateway (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderForm.paymentProcessingFee}
                    onChange={(e) =>
                      setOrderForm((f) => ({ ...f, paymentProcessingFee: Number(e.target.value) || 0 }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Frete Lojista (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={orderForm.sellerShippingCost}
                    onChange={(e) =>
                      setOrderForm((f) => ({ ...f, sellerShippingCost: Number(e.target.value) || 0 }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-600">Repasse Líquido Estimado no Financeiro:</span>
                <strong className="font-mono text-sm text-emerald-700 tabular-nums">
                  {formatBRL(
                    orderForm.unitPrice * orderForm.qty +
                      orderForm.buyerShippingAmount -
                      orderForm.marketplaceFeeAmount -
                      orderForm.paymentProcessingFee -
                      orderForm.sellerShippingCost -
                      orderForm.taxWithheld
                  )}
                </strong>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOrderModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingOrder}
                  className="px-5 py-2 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60"
                >
                  {submittingOrder ? 'Processando...' : 'Confirmar Venda & Baixar Estoque'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
