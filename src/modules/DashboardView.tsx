import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Clock,
  CreditCard,
  Globe,
  Package,
  Stamp,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatBRL, todayIsoDate } from '../lib/format';
import {
  CashMovement,
  MarketplaceOrder,
  PaymentTransaction,
  Product,
  Sale,
  ServiceOrder,
  TimeEntry,
} from '../types/erp';

export type NavSection =
  | 'dashboard'
  | 'vendas'
  | 'caixa'
  | 'pagamentos'
  | 'estoque'
  | 'marketplaces'
  | 'clientes'
  | 'agenda'
  | 'ponto'
  | 'comissoes'
  | 'financeiro'
  | 'fiscal'
  | 'equipe'
  | 'configuracoes';

export function DashboardView({
  products,
  sales,
  serviceOrders,
  cashMovements,
  timeEntries,
  marketplaceOrders = [],
  paymentTransactions = [],
  onNavigate,
}: {
  products: Product[];
  sales: Sale[];
  serviceOrders: ServiceOrder[];
  cashMovements: CashMovement[];
  timeEntries: TimeEntry[];
  marketplaceOrders?: MarketplaceOrder[];
  paymentTransactions?: PaymentTransaction[];
  onNavigate: (sec: NavSection) => void;
}) {
  const { staffProfile, hasPermission } = useAuth();
  const today = todayIsoDate();

  const canFinancial = hasPermission('canAccessFinancial');
  const canCashier = hasPermission('canAccessCashier');
  const canStock = hasPermission('canManageStock') || hasPermission('canSeparateOrders');
  const canSell = hasPermission('canSell');
  const canMarketplaces =
    hasPermission('canManageStock') || canFinancial || hasPermission('canManageSettings');
  const canPayments =
    canCashier || canFinancial || canSell || hasPermission('canManageSettings');

  const awaitingSeparation = sales.filter((s) => s.status === 'aguardando_separacao').length;
  const readyForCashier = sales.filter((s) => s.status === 'separado_carimbado' || s.status === 'reaberta').length;
  const lowStockCount = products.filter((p) => p.active && p.stockQty <= p.minStock).length;

  const todaySalesTotal = sales
    .filter((s) => s.status === 'pago' && (s.paidAt || '').startsWith(today))
    .reduce((acc, s) => acc + s.total, 0);

  const todayEntries = cashMovements
    .filter((m) => m.sessionDate === today && m.type === 'entrada')
    .reduce((acc, m) => acc + m.amount, 0);
  const todayExits = cashMovements
    .filter((m) => m.sessionDate === today && m.type === 'saida')
    .reduce((acc, m) => acc + m.amount, 0);

  const openOsCount = serviceOrders.filter(
    (os) => os.status === 'agendada' || os.status === 'em_andamento'
  ).length;

  const activeMktOrders = marketplaceOrders.filter(
    (o) => o.status !== 'cancelado' && o.status !== 'devolvido'
  );
  const mktNetTotal = activeMktOrders.reduce((acc, o) => acc + (o.netPayoutAmount || 0), 0);

  const approvedPaymentsNet = paymentTransactions
    .filter((t) => t.status === 'aprovado')
    .reduce((acc, t) => acc + (t.netAmount || 0), 0);
  const pendingPaymentsCount = paymentTransactions.filter((t) => t.status === 'pendente').length;

  return (
    <div className="space-y-6">
      {/* Boas-vindas & Ação Rápida */}
      <div className="bg-navy-900 text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-gold-400">Operação em Nuvem</p>
          <h2 className="text-2xl font-bold mt-0.5">
            Olá, {staffProfile?.name || 'Colaborador'}
          </h2>
          <p className="text-sm text-slate-300 mt-1">
            Selecione um módulo abaixo ou registre seu ponto eletrônico diretamente pelo celular.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('ponto')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs whitespace-nowrap"
          >
            <Clock className="w-4 h-4" />
            Bater Ponto Agora
          </button>
          {canSell && (
            <button
              type="button"
              onClick={() => onNavigate('vendas')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-800 hover:bg-navy-700 border border-navy-600 text-white font-semibold text-xs whitespace-nowrap"
            >
              Novo Orçamento / Venda
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* KPIs visíveis conforme permissões do cargo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {(canFinancial || canCashier || canSell) && (
          <button
            type="button"
            onClick={() => onNavigate(canCashier ? 'caixa' : 'vendas')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Vendas Pagas Hoje</span>
              <TrendingUp className="w-4 h-4 text-navy-900" />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {formatBRL(todaySalesTotal)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {readyForCashier} aguardando pagamento no caixa
            </p>
          </button>
        )}

        {(canStock || canSell) && (
          <button
            type="button"
            onClick={() => onNavigate('vendas')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Separação no Estoque</span>
              <Stamp className="w-4 h-4 text-gold-500" />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {awaitingSeparation}
            </p>
            <p className="text-xs text-slate-500 mt-1">Pedidos para separar e carimbar</p>
          </button>
        )}

        {canStock && (
          <button
            type="button"
            onClick={() => onNavigate('estoque')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Estoque Baixo / Mínimo</span>
              <AlertTriangle className={`w-4 h-4 ${lowStockCount > 0 ? 'text-red-600' : 'text-slate-400'}`} />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {lowStockCount}
            </p>
            <p className="text-xs text-slate-500 mt-1">Itens para lista de compra</p>
          </button>
        )}

        {canMarketplaces && (
          <button
            type="button"
            onClick={() => onNavigate('marketplaces')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Marketplaces & Canais</span>
              <Globe className="w-4 h-4 text-navy-900" />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {formatBRL(mktNetTotal)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {activeMktOrders.length} pedido(s) líquido(s) sincronizado(s)
            </p>
          </button>
        )}

        {(canFinancial || canCashier) && (
          <button
            type="button"
            onClick={() => onNavigate(canFinancial ? 'financeiro' : 'caixa')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Saldo Caixa Hoje</span>
              <CreditCard className="w-4 h-4 text-navy-900" />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {formatBRL(todayEntries - todayExits)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Entradas {formatBRL(todayEntries)} · Saídas {formatBRL(todayExits)}
            </p>
          </button>
        )}

        {canPayments && (
          <button
            type="button"
            onClick={() => onNavigate('pagamentos')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Pagamentos & Maquininha</span>
              <Wallet className="w-4 h-4 text-navy-900" />
            </div>
            <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
              {formatBRL(approvedPaymentsNet)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {pendingPaymentsCount} cobrança(s) pendente(s) · Mercado Pago / InfinitePay
            </p>
          </button>
        )}

        <button
          type="button"
          onClick={() => onNavigate('agenda')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Agenda de Serviços</span>
            <Calendar className="w-4 h-4 text-navy-900" />
          </div>
          <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
            {openOsCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Ordens agendadas ou em execução</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ponto')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-navy-900/40 transition-colors"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Registros de Ponto</span>
            <Package className="w-4 h-4 text-navy-900" />
          </div>
          <p className="text-2xl font-mono font-bold text-navy-900 mt-2 tabular-nums">
            {timeEntries.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">Batidas registradas com selfie e GPS</p>
        </button>
      </div>
    </div>
  );
}
