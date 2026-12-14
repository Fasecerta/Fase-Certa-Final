import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Link2,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Smartphone,
  Wallet,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { erpDoc, erpServerTimestamp, erpSetDoc, getApiAuthHeaders, notifyOperatorStoreChange } from '../lib/erpDb';
import { formatBRL, formatDateTime } from '../lib/format';
import { PaymentTransaction, Product, Sale } from '../types/erp';

interface GatewayEnvInfo {
  mercadopago: {
    configured: boolean;
    webhookSecretConfigured: boolean;
    webhookUrl: string;
    missingVars: string[];
  };
  infinitepay: {
    configured: boolean;
    apiKeyConfigured: boolean;
    handleLabel: string;
    webhookUrl: string;
    missingVars: string[];
  };
}

export function PaymentsHubModule({
  products,
  sales,
  paymentTransactions,
  onToast,
}: {
  products: Product[];
  sales: Sale[];
  paymentTransactions: PaymentTransaction[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { storeSettings, hasPermission } = useAuth();
  const canOperate =
    hasPermission('canAccessCashier') ||
    hasPermission('canAccessFinancial') ||
    hasPermission('canSell') ||
    hasPermission('canManageSettings');
  const canManageSettings = hasPermission('canManageSettings') || hasPermission('canAccessFinancial');

  const [tab, setTab] = useState<'transacoes' | 'cobrar' | 'configurar'>('transacoes');
  const [providerFilter, setProviderFilter] = useState<'todos' | 'mercadopago' | 'infinitepay' | 'maquininha_pos'>('todos');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [gwInfo, setGwInfo] = useState<GatewayEnvInfo | null>(null);

  // Link de Cobrança Form
  const [linkCustomer, setLinkCustomer] = useState('');
  const [linkPhone, setLinkPhone] = useState('');
  const [linkProvider, setLinkProvider] = useState<'mercadopago' | 'infinitepay'>('mercadopago');
  const [linkMethod, setLinkMethod] = useState<'pix' | 'checkout_web'>('pix');
  const [linkProductId, setLinkProductId] = useState('');
  const [linkQty, setLinkQty] = useState(1);
  const [linkSubmitting, setLinkSubmitting] = useState(false);
  const [createdLinkTx, setCreatedLinkTx] = useState<PaymentTransaction | null>(null);

  // Maquininha POS Form
  const [posProvider, setPosProvider] = useState<'infinitepay' | 'mercadopago'>('infinitepay');
  const [posMethod, setPosMethod] = useState<'credito' | 'debito' | 'pix'>('credito');
  const [posInstallments, setPosInstallments] = useState(1);
  const [posBrand, setPosBrand] = useState('Visa / Mastercard');
  const [posNsu, setPosNsu] = useState('');
  const [posCustomer, setPosCustomer] = useState('Cliente Balcão');
  const [posSaleId, setPosSaleId] = useState('');
  const [posProductId, setPosProductId] = useState('');
  const [posQty, setPosQty] = useState(1);
  const [posGross, setPosGross] = useState('');
  const [posFee, setPosFee] = useState('');
  const [posSubmitting, setPosSubmitting] = useState(false);

  // Gateway Fees Config Form
  const [feeForm, setFeeForm] = useState({
    pixFeePct: storeSettings.paymentGatewayConfig?.pixFeePct ?? 0.99,
    debitFeePct: storeSettings.paymentGatewayConfig?.debitFeePct ?? 1.37,
    creditCashFeePct: storeSettings.paymentGatewayConfig?.creditCashFeePct ?? 3.15,
    creditInstallmentFeePct: storeSettings.paymentGatewayConfig?.creditInstallmentFeePct ?? 5.39,
    infinitePayHandleLabel: storeSettings.paymentGatewayConfig?.infinitePayHandleLabel ?? '',
  });
  const [savingFees, setSavingFees] = useState(false);

  const loadGatewayConfig = useCallback(async () => {
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/payments/config', { headers, cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as { gateways?: GatewayEnvInfo };
      if (data.gateways) setGwInfo(data.gateways);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadGatewayConfig();
  }, [loadGatewayConfig]);

  useEffect(() => {
    if (storeSettings.paymentGatewayConfig) {
      setFeeForm({
        pixFeePct: storeSettings.paymentGatewayConfig.pixFeePct ?? 0.99,
        debitFeePct: storeSettings.paymentGatewayConfig.debitFeePct ?? 1.37,
        creditCashFeePct: storeSettings.paymentGatewayConfig.creditCashFeePct ?? 3.15,
        creditInstallmentFeePct: storeSettings.paymentGatewayConfig.creditInstallmentFeePct ?? 5.39,
        infinitePayHandleLabel: storeSettings.paymentGatewayConfig.infinitePayHandleLabel ?? '',
      });
    }
  }, [storeSettings.paymentGatewayConfig]);

  const openSalesForPos = useMemo(
    () => sales.filter((s) => s.status !== 'pago' && s.status !== 'cancelada'),
    [sales]
  );

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return paymentTransactions.filter((tx) => {
      if (providerFilter !== 'todos' && tx.provider !== providerFilter) return false;
      if (!q) return true;
      return (
        tx.orderNumber.toLowerCase().includes(q) ||
        tx.customerName.toLowerCase().includes(q) ||
        (tx.nsuCode || '').toLowerCase().includes(q) ||
        tx.orderNsu.toLowerCase().includes(q)
      );
    });
  }, [paymentTransactions, providerFilter, search]);

  const summary = useMemo(() => {
    const approved = paymentTransactions.filter((t) => t.status === 'aprovado');
    const pending = paymentTransactions.filter((t) => t.status === 'pendente');
    const grossApproved = approved.reduce((acc, t) => acc + (Number(t.grossAmount) || 0), 0);
    const totalFees = approved.reduce((acc, t) => acc + (Number(t.feeAmount) || 0), 0);
    const netApproved = approved.reduce((acc, t) => acc + (Number(t.netAmount) || 0), 0);
    const pendingTotal = pending.reduce((acc, t) => acc + (Number(t.grossAmount) || 0), 0);
    return {
      grossApproved,
      totalFees,
      netApproved,
      pendingCount: pending.length,
      pendingTotal,
    };
  }, [paymentTransactions]);

  const handleCheckStatus = async (txId: string) => {
    setBusyId(txId);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/payments/${encodeURIComponent(txId)}/check`, {
        method: 'POST',
        headers,
      });
      const data = (await resp.json()) as { approved?: boolean; message?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Erro ao consultar gateway.');
      notifyOperatorStoreChange();
      onToast(data.approved ? 'success' : 'success', data.message || 'Status atualizado.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Falha na consulta.');
    } finally {
      setBusyId(null);
    }
  };

  const handleManualConfirm = async (txId: string) => {
    setBusyId(txId);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/payments/${encodeURIComponent(txId)}/confirm`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Erro ao confirmar recebimento.');
      notifyOperatorStoreChange();
      onToast('success', 'Recebimento confirmado! Estoque baixado e financeiro lançado.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Falha ao confirmar.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelTx = async (txId: string) => {
    setBusyId(txId);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/payments/${encodeURIComponent(txId)}/cancel`, {
        method: 'POST',
        headers,
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Erro ao cancelar cobrança.');
      notifyOperatorStoreChange();
      onToast('success', 'Cobrança cancelada.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao cancelar.');
    } finally {
      setBusyId(null);
    }
  };

  const handleGeneratePaymentLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkProductId) {
      onToast('error', 'Selecione um produto do estoque para gerar o link.');
      return;
    }
    setLinkSubmitting(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/payments/link', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: linkCustomer.trim() || 'Cliente WhatsApp',
          customerPhone: linkPhone.trim(),
          provider: linkProvider,
          method: linkProvider === 'infinitepay' ? 'checkout_web' : linkMethod,
          items: [{ productId: linkProductId, qty: Math.max(1, linkQty) }],
        }),
      });
      const data = (await resp.json()) as {
        transaction?: PaymentTransaction;
        gatewayNotice?: string;
        error?: string;
      };
      if (!resp.ok || !data.transaction) {
        throw new Error(data.error || 'Falha ao gerar cobrança.');
      }
      setCreatedLinkTx(data.transaction);
      notifyOperatorStoreChange();
      onToast(
        'success',
        data.gatewayNotice || `Cobrança ${data.transaction.orderNumber} gerada com sucesso!`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao gerar link.');
    } finally {
      setLinkSubmitting(false);
    }
  };

  const handleRecordPosSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setPosSubmitting(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/payments/pos', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: posProvider,
          method: posMethod,
          installments: posMethod === 'credito' ? posInstallments : 1,
          cardBrand: posBrand.trim(),
          nsuCode: posNsu.trim(),
          customerName: posCustomer.trim() || 'Cliente Balcão',
          saleId: posSaleId || undefined,
          items: posProductId ? [{ productId: posProductId, qty: Math.max(1, posQty) }] : [],
          grossAmount: posGross ? Number(posGross) : undefined,
          feeAmount: posFee !== '' ? Number(posFee) : undefined,
        }),
      });
      const data = (await resp.json()) as { transaction?: PaymentTransaction; error?: string };
      if (!resp.ok || !data.transaction) {
        throw new Error(data.error || 'Erro ao lançar recebimento da maquininha.');
      }
      setPosNsu('');
      setPosGross('');
      setPosFee('');
      setPosSaleId('');
      setPosProductId('');
      notifyOperatorStoreChange();
      onToast(
        'success',
        `Venda ${data.transaction.orderNumber} (${posProvider === 'infinitepay' ? 'InfinitePay' : 'Mercado Pago Point'}) lançada no financeiro!`
      );
      setTab('transacoes');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao registrar maquininha.');
    } finally {
      setPosSubmitting(false);
    }
  };

  const handleSaveFeeSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFees(true);
    try {
      await erpSetDoc(
        erpDoc('store_settings', 'main'),
        {
          ...storeSettings,
          paymentGatewayConfig: {
            pixFeePct: Number(feeForm.pixFeePct) || 0,
            debitFeePct: Number(feeForm.debitFeePct) || 0,
            creditCashFeePct: Number(feeForm.creditCashFeePct) || 0,
            creditInstallmentFeePct: Number(feeForm.creditInstallmentFeePct) || 0,
            infinitePayHandleLabel: feeForm.infinitePayHandleLabel.trim(),
            mpEnabled: true,
            infinitePayEnabled: true,
            defaultOnlineProvider: 'mercadopago',
          },
          updatedAt: erpServerTimestamp(),
        },
        { merge: true }
      );
      notifyOperatorStoreChange();
      void loadGatewayConfig();
      onToast('success', 'Taxas e preferências dos gateways atualizadas.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao salvar taxas.');
    } finally {
      setSavingFees(false);
    }
  };

  const copyText = (value: string, label: string) => {
    void navigator.clipboard.writeText(value);
    onToast('success', `${label} copiado!`);
  };

  if (!canOperate) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-600">
        Seu perfil não possui permissão para operar o hub de pagamentos e maquininhas.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho Híbrido Fase Certa */}
      <div className="bg-navy-900 text-white rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-navy-800">
        <div>
          <p className="text-xs font-semibold text-gold-400">
            Gateway Unificado · Loja Online &amp; Maquininhas
          </p>
          <h2 className="text-xl font-bold mt-0.5">
            Mercado Pago (Pix/Cartão) &amp; InfinitePay (Link/Maquininha)
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Pagamentos aprovados na loja virtual ou maquininha baixam o estoque em tempo real e
            lançam bruto, taxa e líquido direto no financeiro.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('transacoes')}
            className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
              tab === 'transacoes'
                ? 'bg-gold-400 text-navy-900'
                : 'bg-navy-800 text-slate-200 hover:bg-navy-700'
            }`}
          >
            Transações ({paymentTransactions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('cobrar')}
            className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
              tab === 'cobrar'
                ? 'bg-gold-400 text-navy-900'
                : 'bg-navy-800 text-slate-200 hover:bg-navy-700'
            }`}
          >
            Link &amp; Maquininha POS
          </button>
          <button
            type="button"
            onClick={() => setTab('configurar')}
            className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
              tab === 'configurar'
                ? 'bg-gold-400 text-navy-900'
                : 'bg-navy-800 text-slate-200 hover:bg-navy-700'
            }`}
          >
            Conectar APIs &amp; Taxas
          </button>
        </div>
      </div>

      {/* KPIs Tabulares */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Recebido Aprovado (Bruto)</p>
          <p className="font-mono tabular-nums text-xl font-bold text-navy-900 mt-1">
            {formatBRL(summary.grossApproved)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Taxas Operadoras</p>
          <p className="font-mono tabular-nums text-xl font-bold text-rose-600 mt-1">
            -{formatBRL(summary.totalFees)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Repasse Líquido Real</p>
          <p className="font-mono tabular-nums text-xl font-bold text-emerald-700 mt-1">
            {formatBRL(summary.netApproved)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Aguardando Pagamento</p>
          <p className="font-mono tabular-nums text-xl font-bold text-amber-600 mt-1">
            {summary.pendingCount} ({formatBRL(summary.pendingTotal)})
          </p>
        </div>
      </div>

      {tab === 'transacoes' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'todos', label: 'Todos' },
                { id: 'mercadopago', label: 'Mercado Pago' },
                { id: 'infinitepay', label: 'InfinitePay' },
                { id: 'maquininha_pos', label: 'Maquininha Geral' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProviderFilter(opt.id as typeof providerFilter)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                    providerFilter === opt.id
                      ? 'bg-navy-900 text-gold-400'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar pedido, cliente ou NSU..."
                className="pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs w-full md:w-64 focus:outline-none focus:border-navy-700"
              />
            </div>
          </div>

          {filteredTx.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-sm text-slate-500">
              <Wallet className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-semibold text-navy-900">Nenhuma transação encontrada</p>
              <p className="text-xs">
                Compras da loja online, links de cobrança ou vendas lançadas na maquininha aparecem aqui.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-3 font-semibold">Pedido / Data</th>
                    <th className="py-2.5 pr-3 font-semibold">Cliente &amp; Origem</th>
                    <th className="py-2.5 pr-3 font-semibold">Gateway / Meio</th>
                    <th className="py-2.5 pr-3 font-semibold text-right">Bruto</th>
                    <th className="py-2.5 pr-3 font-semibold text-right">Taxa</th>
                    <th className="py-2.5 pr-3 font-semibold text-right">Líquido</th>
                    <th className="py-2.5 pr-3 font-semibold">Status</th>
                    <th className="py-2.5 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTx.map((tx) => {
                    const isPending = tx.status === 'pendente';
                    const isApproved = tx.status === 'aprovado';
                    const providerLabel =
                      tx.provider === 'infinitepay'
                        ? 'InfinitePay'
                        : tx.provider === 'mercadopago'
                          ? 'Mercado Pago'
                          : 'Maquininha POS';
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-3">
                          <p className="font-mono font-bold text-navy-900">{tx.orderNumber}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateTime(tx.createdAt)}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-slate-900">{tx.customerName}</p>
                          <p className="text-[11px] text-slate-500">
                            {tx.source === 'loja_online'
                              ? 'Compra na Vitrine'
                              : tx.source === 'link_cobranca'
                                ? 'Link de Cobrança'
                                : 'Maquininha Balcão'}
                            {tx.nsuCode ? ` · NSU ${tx.nsuCode}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-navy-700">{providerLabel}</p>
                          <p className="text-[11px] text-slate-500">
                            {tx.method.toUpperCase()}
                            {tx.installments > 1 ? ` ${tx.installments}x` : ''}
                            {tx.cardBrand ? ` · ${tx.cardBrand}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums font-semibold">
                          {formatBRL(tx.grossAmount)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-rose-600">
                          -{formatBRL(tx.feeAmount)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatBRL(tx.netAmount)}
                        </td>
                        <td className="py-3 pr-3">
                          <span
                            className={`text-[11px] font-bold ${
                              isApproved
                                ? 'text-emerald-700'
                                : isPending
                                  ? 'text-amber-700'
                                  : 'text-rose-600'
                            }`}
                          >
                            {isApproved
                              ? 'Aprovado'
                              : isPending
                                ? 'Pendente'
                                : 'Cancelado'}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {tx.checkoutUrl && isPending && (
                              <button
                                type="button"
                                onClick={() => copyText(tx.checkoutUrl || '', 'Link de pagamento')}
                                title="Copiar link"
                                className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-navy-900"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {isPending && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === tx.id}
                                  onClick={() => void handleCheckStatus(tx.id)}
                                  title="Consultar status na API"
                                  className="px-2.5 py-1 rounded bg-navy-700 hover:bg-navy-600 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-3 h-3 ${busyId === tx.id ? 'animate-spin' : ''}`}
                                  />
                                  <span>Consultar</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === tx.id}
                                  onClick={() => void handleManualConfirm(tx.id)}
                                  title="Confirmar pagamento e baixar estoque"
                                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Baixar</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === tx.id}
                                  onClick={() => void handleCancelTx(tx.id)}
                                  title="Cancelar"
                                  className="p-1.5 rounded text-rose-600 hover:bg-rose-50"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {tx.receiptUrl && (
                              <a
                                href={tx.receiptUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded bg-slate-100 text-navy-700 hover:bg-slate-200"
                                title="Ver comprovante"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'cobrar' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Gerar Link de Cobrança Online (Mercado Pago ou InfinitePay) */}
          <form
            onSubmit={handleGeneratePaymentLink}
            className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-navy-900">
              <Link2 className="w-5 h-5 text-navy-700" />
              <h3 className="font-bold text-base">Gerar Link de Cobrança / Pix WhatsApp</h3>
            </div>
            <p className="text-xs text-slate-500">
              Crie um link do InfinitePay ou QR Code Pix/Checkout Pro do Mercado Pago vinculado ao
              estoque para enviar ao cliente.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome do Cliente
                </label>
                <input
                  type="text"
                  required
                  value={linkCustomer}
                  onChange={(e) => setLinkCustomer(e.target.value)}
                  placeholder="Ex: Maria Clara"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  WhatsApp (opcional)
                </label>
                <input
                  type="text"
                  value={linkPhone}
                  onChange={(e) => setLinkPhone(e.target.value)}
                  placeholder="(62) 99999-9999"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Produto do Estoque
                </label>
                <select
                  required
                  value={linkProductId}
                  onChange={(e) => setLinkProductId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="">Selecione um produto...</option>
                  {products
                    .filter((p) => p.active && p.stockQty > 0)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatBRL(p.salePrice)} · {p.stockQty} un.)
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Qtd</label>
                <input
                  type="number"
                  min={1}
                  value={linkQty}
                  onChange={(e) => setLinkQty(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Provedor</label>
                <select
                  value={linkProvider}
                  onChange={(e) =>
                    setLinkProvider(e.target.value === 'infinitepay' ? 'infinitepay' : 'mercadopago')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="mercadopago">Mercado Pago</option>
                  <option value="infinitepay">InfinitePay (Link Integrado)</option>
                </select>
              </div>
              {linkProvider === 'mercadopago' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Modalidade
                  </label>
                  <select
                    value={linkMethod}
                    onChange={(e) =>
                      setLinkMethod(e.target.value === 'checkout_web' ? 'checkout_web' : 'pix')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  >
                    <option value="pix">Pix Instantâneo (QR Code)</option>
                    <option value="checkout_web">Checkout Pro (Cartão/Boleto)</option>
                  </select>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={linkSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-400 font-bold text-xs disabled:opacity-60"
            >
              {linkSubmitting ? 'Gerando...' : 'Gerar Cobrança Online'}
            </button>

            {createdLinkTx && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center justify-between font-bold text-navy-900">
                  <span>Cobrança {createdLinkTx.orderNumber}</span>
                  <span className="font-mono">{formatBRL(createdLinkTx.grossAmount)}</span>
                </div>
                {createdLinkTx.pixQrCode && (
                  <button
                    type="button"
                    onClick={() => copyText(createdLinkTx.pixQrCode || '', 'Código Pix')}
                    className="w-full py-2 px-3 rounded-lg bg-navy-700 text-white font-semibold flex items-center justify-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Copiar Pix Copia e Cola</span>
                  </button>
                )}
                {createdLinkTx.checkoutUrl && (
                  <button
                    type="button"
                    onClick={() => copyText(createdLinkTx.checkoutUrl || '', 'Link de pagamento')}
                    className="w-full py-2 px-3 rounded-lg bg-gold-400 text-navy-900 font-bold flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar Link de Pagamento</span>
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Lançar Maquininha Presencial InfinitePay / Mercado Pago Point */}
          <form
            onSubmit={handleRecordPosSale}
            className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-navy-900">
              <Smartphone className="w-5 h-5 text-navy-700" />
              <h3 className="font-bold text-base">Lançar Maquininha Física (POS / Balcão)</h3>
            </div>
            <p className="text-xs text-slate-500">
              Registre uma venda passada na maquininha da InfinitePay ou Mercado Pago Point com
              NSU, parcelas e abatimento automático da taxa no financeiro.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Maquininha Utilizada
                </label>
                <select
                  value={posProvider}
                  onChange={(e) =>
                    setPosProvider(e.target.value === 'mercadopago' ? 'mercadopago' : 'infinitepay')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="infinitepay">InfinitePay (Maquininha)</option>
                  <option value="mercadopago">Mercado Pago Point</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Forma na Maquininha
                </label>
                <select
                  value={posMethod}
                  onChange={(e) =>
                    setPosMethod(
                      e.target.value === 'pix'
                        ? 'pix'
                        : e.target.value === 'debito'
                          ? 'debito'
                          : 'credito'
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="credito">Cartão de Crédito</option>
                  <option value="debito">Cartão de Débito</option>
                  <option value="pix">Pix na Maquininha</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Parcelas</label>
                <input
                  type="number"
                  min={1}
                  max={18}
                  disabled={posMethod !== 'credito'}
                  value={posMethod === 'credito' ? posInstallments : 1}
                  onChange={(e) => setPosInstallments(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Bandeira</label>
                <input
                  type="text"
                  value={posBrand}
                  onChange={(e) => setPosBrand(e.target.value)}
                  placeholder="Visa / Master / Elo"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Código NSU / Doc
                </label>
                <input
                  type="text"
                  value={posNsu}
                  onChange={(e) => setPosNsu(e.target.value)}
                  placeholder="Ex: 894120"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vincular Pedido Aberto (opcional)
                </label>
                <select
                  value={posSaleId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPosSaleId(id);
                    const found = openSalesForPos.find((s) => s.id === id);
                    if (found) {
                      setPosGross(String(found.total));
                      setPosCustomer(found.clientName);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="">Venda avulsa / produto direto</option>
                  {openSalesForPos.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.number} · {s.clientName} ({formatBRL(s.total)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Cliente
                </label>
                <input
                  type="text"
                  value={posCustomer}
                  onChange={(e) => setPosCustomer(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>

            {!posSaleId && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Baixar Produto do Estoque (opcional)
                  </label>
                  <select
                    value={posProductId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setPosProductId(pid);
                      const prod = products.find((p) => p.id === pid);
                      if (prod && !posGross) {
                        setPosGross(String((prod.salePrice * posQty).toFixed(2)));
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  >
                    <option value="">Sem vínculo de produto específico</option>
                    {products
                      .filter((p) => p.active && p.stockQty > 0)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatBRL(p.salePrice)})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Qtd</label>
                  <input
                    type="number"
                    min={1}
                    value={posQty}
                    onChange={(e) => setPosQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Valor Bruto Recebido (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  required={!posProductId && !posSaleId}
                  value={posGross}
                  onChange={(e) => setPosGross(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Taxa Maquininha R$ (vazio = automático)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={posFee}
                  onChange={(e) => setPosFee(e.target.value)}
                  placeholder="Automático pela % configurada"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={posSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs disabled:opacity-60"
            >
              {posSubmitting ? 'Registrando...' : 'Registrar Venda da Maquininha'}
            </button>
          </form>
        </div>
      )}

      {tab === 'configurar' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Status das Credenciais & Webhooks */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <h3 className="font-bold text-base text-navy-900">
              Conexão API &amp; Webhooks (Settings &gt; Secrets)
            </h3>

            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-navy-900 flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-navy-700" />
                  Mercado Pago (Pix, Checkout Pro &amp; Point)
                </span>
                <span
                  className={`text-xs font-bold ${
                    gwInfo?.mercadopago.configured ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {gwInfo?.mercadopago.configured ? 'Token Conectado' : 'Aguardando Secret'}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Cadastre em <strong>Settings &gt; Secrets</strong>:{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">
                  MERCADOPAGO_ACCESS_TOKEN
                </code>{' '}
                e opcionalmente{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">
                  MERCADOPAGO_WEBHOOK_SECRET
                </code>
                .
              </p>
              {gwInfo?.mercadopago.webhookUrl && (
                <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2">
                  <code className="text-[11px] font-mono text-slate-700 truncate flex-1">
                    {gwInfo.mercadopago.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(gwInfo.mercadopago.webhookUrl, 'Webhook Mercado Pago')
                    }
                    className="px-2.5 py-1 rounded bg-navy-900 text-gold-400 text-[11px] font-bold shrink-0"
                  >
                    Copiar
                  </button>
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-navy-900 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-gold-500" />
                  InfinitePay (Checkout Integrado &amp; Maquininha)
                </span>
                <span
                  className={`text-xs font-bold ${
                    gwInfo?.infinitepay.configured ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {gwInfo?.infinitepay.configured
                    ? `InfiniteTag @${gwInfo.infinitepay.handleLabel}`
                    : 'Aguardando Handle'}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Cadastre em <strong>Settings &gt; Secrets</strong> sua InfiniteTag em{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">
                  INFINITEPAY_HANDLE
                </code>{' '}
                (sem o @ ou $) e opcionalmente{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">
                  INFINITEPAY_API_KEY
                </code>
                .
              </p>
              {gwInfo?.infinitepay.webhookUrl && (
                <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2">
                  <code className="text-[11px] font-mono text-slate-700 truncate flex-1">
                    {gwInfo.infinitepay.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(gwInfo.infinitepay.webhookUrl, 'Webhook InfinitePay')
                    }
                    className="px-2.5 py-1 rounded bg-navy-900 text-gold-400 text-[11px] font-bold shrink-0"
                  >
                    Copiar
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Taxas Médias & Preferências */}
          <form
            onSubmit={handleSaveFeeSettings}
            className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
          >
            <h3 className="font-bold text-base text-navy-900">
              Taxas Padrão para Apuração Contábil Automática
            </h3>
            <p className="text-xs text-slate-500">
              Esses percentuais permitem que cada recebimento online ou da maquininha já lance o
              custo da operadora e o repasse líquido no Financeiro.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Taxa Pix Online (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={feeForm.pixFeePct}
                  onChange={(e) => setFeeForm((p) => ({ ...p, pixFeePct: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Taxa Débito (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={feeForm.debitFeePct}
                  onChange={(e) => setFeeForm((p) => ({ ...p, debitFeePct: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Taxa Crédito à Vista (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={feeForm.creditCashFeePct}
                  onChange={(e) =>
                    setFeeForm((p) => ({ ...p, creditCashFeePct: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Taxa Crédito Parcelado (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={feeForm.creditInstallmentFeePct}
                  onChange={(e) =>
                    setFeeForm((p) => ({ ...p, creditInstallmentFeePct: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                InfiniteTag de Referência (exibição)
              </label>
              <input
                type="text"
                value={feeForm.infinitePayHandleLabel}
                onChange={(e) =>
                  setFeeForm((p) => ({ ...p, infinitePayHandleLabel: e.target.value }))
                }
                placeholder="ex: fasecertago"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>

            {canManageSettings && (
              <button
                type="submit"
                disabled={savingFees}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-400 font-bold text-xs disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                <span>{savingFees ? 'Salvando...' : 'Salvar Taxas & Preferências'}</span>
              </button>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
