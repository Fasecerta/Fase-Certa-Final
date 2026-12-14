import React, { useMemo, useState } from 'react';
import { BarChart3, CalendarDays, Download, Layers, Plus, Printer, TrendingDown, TrendingUp } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  erpUpdateDoc,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import {
  currentMonthPrefix,
  formatBRL,
  formatDateTime,
  generateDocId,
  todayIsoDate,
} from '../lib/format';
import { CashMovement, Commission, MarketplaceOrder, Product, Sale, ServiceOrder } from '../types/erp';

export function FinancialModule({
  cashMovements,
  sales,
  serviceOrders,
  products,
  commissions,
  marketplaceOrders = [],
  onToast,
}: {
  cashMovements: CashMovement[];
  sales: Sale[];
  serviceOrders: ServiceOrder[];
  products: Product[];
  commissions: Commission[];
  marketplaceOrders?: MarketplaceOrder[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { currentUserUid, currentUserName, storeSettings, hasPermission } = useAuth();
  const canFinancial = hasPermission('canAccessFinancial');

  const [tab, setTab] = useState<'diario' | 'mensal' | 'gerencial' | 'contabil'>('diario');
  const [selectedDay, setSelectedDay] = useState(todayIsoDate());
  const [selectedMonth, setSelectedMonth] = useState(currentMonthPrefix());

  // Lançamento de Despesa / Entrada
  const [movType, setMovType] = useState<'saida' | 'entrada'>('saida');
  const [category, setCategory] = useState(storeSettings.expenseCategories[0] || 'Material de Limpeza');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('Dinheiro');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showNewCat, setShowNewCat] = useState(false);

  const dayMovements = useMemo(
    () => cashMovements.filter((m) => m.sessionDate === selectedDay),
    [cashMovements, selectedDay]
  );

  const dayEntries = useMemo(
    () => dayMovements.filter((m) => m.type === 'entrada').reduce((acc, m) => acc + m.amount, 0),
    [dayMovements]
  );
  const dayExits = useMemo(
    () => dayMovements.filter((m) => m.type === 'saida').reduce((acc, m) => acc + m.amount, 0),
    [dayMovements]
  );

  const monthMovements = useMemo(
    () => cashMovements.filter((m) => m.sessionDate.startsWith(selectedMonth)),
    [cashMovements, selectedMonth]
  );
  const monthEntries = useMemo(
    () => monthMovements.filter((m) => m.type === 'entrada').reduce((acc, m) => acc + m.amount, 0),
    [monthMovements]
  );
  const monthExits = useMemo(
    () => monthMovements.filter((m) => m.type === 'saida').reduce((acc, m) => acc + m.amount, 0),
    [monthMovements]
  );

  const monthExitsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of monthMovements) {
      if (m.type === 'saida') {
        map[m.category] = (map[m.category] || 0) + m.amount;
      }
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [monthMovements]);

  // Indicadores Gerenciais
  const paidSales = useMemo(() => sales.filter((s) => s.status === 'pago'), [sales]);
  const totalSalesMonth = useMemo(() => {
    return paidSales
      .filter((s) => (s.paidAt || '').startsWith(selectedMonth))
      .reduce((acc, s) => acc + s.total, 0);
  }, [paidSales, selectedMonth]);

  const monthMarketplaceOrders = useMemo(
    () =>
      marketplaceOrders.filter(
        (o) =>
          (o.orderDate || '').startsWith(selectedMonth) &&
          o.status !== 'cancelado' &&
          o.status !== 'devolvido'
      ),
    [marketplaceOrders, selectedMonth]
  );

  const channelDreRows = useMemo(() => {
    const channels = [
      { key: 'mercadolivre', label: 'Mercado Livre' },
      { key: 'shopify', label: 'Shopify' },
      { key: 'shopee', label: 'Shopee' },
      { key: 'tiktok', label: 'TikTok Shop' },
    ];
    const rows = channels.map((c) => {
      const list = monthMarketplaceOrders.filter((o) => o.channel === c.key);
      const gross = list.reduce((a, o) => a + (o.grossAmount || 0), 0);
      const fees = list.reduce(
        (a, o) => a + (o.marketplaceFeeAmount || 0) + (o.paymentProcessingFee || 0) + (o.taxWithheld || 0),
        0
      );
      const shipping = list.reduce((a, o) => a + (o.sellerShippingCost || 0), 0);
      const net = list.reduce((a, o) => a + (o.netPayoutAmount || 0), 0);
      const cogs = list.reduce((a, o) => a + (o.cogsCost || 0), 0);
      const margin = list.reduce((a, o) => a + (o.contributionMargin || 0), 0);
      return { key: c.key, label: c.label, count: list.length, gross, fees, shipping, net, cogs, margin };
    });

    const localSales = paidSales.filter((s) => (s.paidAt || '').startsWith(selectedMonth));
    const localGross = localSales.reduce((a, s) => a + (s.total || 0), 0);
    const localCogs = localSales.reduce((a, s) => {
      const itemCost = (s.items || []).reduce((ia, it) => {
        const prod = products.find((p) => p.id === it.productId);
        return ia + (prod ? prod.costPrice * it.qty : 0);
      }, 0);
      return a + itemCost;
    }, 0);
    rows.push({
      key: 'loja_fisica',
      label: 'Loja Física / Balcão',
      count: localSales.length,
      gross: localGross,
      fees: 0,
      shipping: 0,
      net: localGross,
      cogs: localCogs,
      margin: localGross - localCogs,
    });
    return rows;
  }, [monthMarketplaceOrders, paidSales, products, selectedMonth]);

  const handleExportAccountingCsv = () => {
    const header = [
      'Data',
      'Canal',
      'Pedido',
      'Comprador',
      'Status',
      'Bruto',
      'Frete Comprador',
      'Comissao Marketplace',
      'Taxa Pagamento',
      'Frete Lojista',
      'Retencoes',
      'Repasse Liquido',
      'CMV Custo',
      'Margem Contribuicao',
      'Status Repasse',
    ].join(';');

    const lines = monthMarketplaceOrders.map((o) =>
      [
        o.orderDate,
        o.channelLabel,
        o.orderNumber,
        `"${(o.buyerName || '').replace(/"/g, '""')}"`,
        o.status,
        o.grossAmount.toFixed(2).replace('.', ','),
        o.buyerShippingAmount.toFixed(2).replace('.', ','),
        o.marketplaceFeeAmount.toFixed(2).replace('.', ','),
        o.paymentProcessingFee.toFixed(2).replace('.', ','),
        o.sellerShippingCost.toFixed(2).replace('.', ','),
        o.taxWithheld.toFixed(2).replace('.', ','),
        o.netPayoutAmount.toFixed(2).replace('.', ','),
        o.cogsCost.toFixed(2).replace('.', ','),
        o.contributionMargin.toFixed(2).replace('.', ','),
        o.payoutStatus,
      ].join(';')
    );

    const csv = `\uFEFF${header}\n${lines.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voltstore-contabil-canais-${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('success', `Planilha contábil de ${selectedMonth} exportada.`);
  };

  const salesBySeller = useMemo(() => {
    const map: Record<string, { name: string; count: number; total: number }> = {};
    for (const s of paidSales) {
      const key = s.sellerUid;
      if (!map[key]) map[key] = { name: s.sellerName || 'Vendedor', count: 0, total: 0 };
      map[key].count += 1;
      map[key].total += s.total;
    }
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [paidSales]);

  const stockValuation = useMemo(() => {
    return products.reduce(
      (acc, p) => {
        acc.cost += p.stockQty * p.costPrice;
        acc.sale += p.stockQty * p.salePrice;
        if (p.stockQty <= p.minStock) acc.lowCount += 1;
        return acc;
      },
      { cost: 0, sale: 0, lowCount: 0 }
    );
  }, [products]);

  const completedOsCount = useMemo(
    () => serviceOrders.filter((os) => os.status === 'concluida').length,
    [serviceOrders]
  );

  const pendingCommissionsTotal = useMemo(
    () => commissions.filter((c) => c.status === 'pendente').reduce((acc, c) => acc + c.amount, 0),
    [commissions]
  );

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canFinancial || amount <= 0) return;
    const movId = generateDocId('mov');
    try {
      await erpSetDoc(erpDoc('cash_movements', movId), {
        type: movType,
        category: category.trim() || 'Outros',
        description: description.trim(),
        amount: Number(amount),
        paymentMethod,
        sessionDate: selectedDay,
        createdByUid: currentUserUid,
        createdByName: currentUserName || 'Financeiro',
        createdAt: erpServerTimestamp(),
      });
      setDescription('');
      setAmount(0);
      onToast('success', `${movType === 'saida' ? 'Despesa' : 'Entrada'} lançada no fluxo de caixa.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao lançar movimentação.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `cash_movements/${movId}`);
      }
    }
  };

  const handleCreateCategory = async () => {
    const clean = newCategoryName.trim();
    if (!clean) return;
    if (storeSettings.expenseCategories.includes(clean)) {
      setCategory(clean);
      setShowNewCat(false);
      setNewCategoryName('');
      return;
    }
    const nextCats = [...storeSettings.expenseCategories, clean];
    try {
      await erpUpdateDoc(erpDoc('store_settings', 'main'), {
        expenseCategories: nextCats,
        updatedAt: erpServerTimestamp(),
      });
      setCategory(clean);
      setNewCategoryName('');
      setShowNewCat(false);
      onToast('success', `Categoria "${clean}" adicionada para lançamentos futuros.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao adicionar categoria.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, 'store_settings/main');
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl">
          {[
            { id: 'diario', label: 'Movimento Diário & Despesas', icon: CalendarDays },
            { id: 'mensal', label: 'Relatório Mensal & Fluxo', icon: TrendingUp },
            { id: 'contabil', label: 'DRE & Contabilidade Canais', icon: Layers },
            { id: 'gerencial', label: 'Relatórios Gerenciais', icon: BarChart3 },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === t.id ? 'bg-navy-900 text-white' : 'text-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-navy-900 text-navy-900 text-xs font-bold"
        >
          <Printer className="w-4 h-4" />
          Imprimir Relatório
        </button>
      </div>

      {/* TAB 1: DESPESAS DIÁRIAS & FECHAMENTO DO DIA */}
      {tab === 'diario' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center gap-3 text-xs">
              <label className="font-bold text-navy-900">Data do Fechamento:</label>
              <input
                type="date"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>

            <div className="flex flex-wrap gap-6 text-xs">
              <div>
                <span className="text-slate-500">Entradas:</span>{' '}
                <strong className="font-mono text-emerald-700 tabular-nums">{formatBRL(dayEntries)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Saídas / Despesas:</span>{' '}
                <strong className="font-mono text-red-700 tabular-nums">{formatBRL(dayExits)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Saldo do Dia:</span>{' '}
                <strong className="font-mono text-navy-900 text-sm tabular-nums">
                  {formatBRL(dayEntries - dayExits)}
                </strong>
              </div>
            </div>
          </div>

          {canFinancial && (
            <form onSubmit={handleAddMovement} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs no-print">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-navy-900">Lançar Despesa Diária ou Entrada</h3>
                <button
                  type="button"
                  onClick={() => setShowNewCat(!showNewCat)}
                  className="inline-flex items-center gap-1 text-navy-900 font-semibold hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nova categoria de despesa
                </button>
              </div>

              {showNewCat && (
                <div className="flex gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <input
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="Ex: Energia Elétrica, Manutenção Frota, Internet..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCategory}
                    className="px-4 py-2 rounded-lg bg-navy-900 text-white font-bold"
                  >
                    Salvar Categoria
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as 'saida' | 'entrada')}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="saida">Saída / Despesa</option>
                  <option value="entrada">Entrada / Suprimento</option>
                </select>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {storeSettings.expenseCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  <option value="Suprimento / Outros">Suprimento / Outros</option>
                </select>
                <input
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Descrição (ex: Almoço equipe obra / Combustível)"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-300"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount || ''}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    placeholder="R$"
                    className="w-28 px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="px-2 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Dinheiro">Dinheiro</option>
                    <option value="Pix">Pix</option>
                    <option value="Cartão">Cartão</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                >
                  Registrar Movimentação
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-navy-900 text-white">
                  <th className="py-2.5 px-4">Hora</th>
                  <th className="py-2.5 px-4">Tipo</th>
                  <th className="py-2.5 px-4">Categoria</th>
                  <th className="py-2.5 px-4">Descrição</th>
                  <th className="py-2.5 px-4">Forma</th>
                  <th className="py-2.5 px-4 text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dayMovements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Nenhuma movimentação registrada nesta data.
                    </td>
                  </tr>
                ) : (
                  dayMovements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{formatDateTime(m.createdAt)}</td>
                      <td className="py-2.5 px-4 font-semibold">
                        {m.type === 'entrada' ? (
                          <span className="text-emerald-700 inline-flex items-center gap-1">
                            <TrendingUp className="w-3.5 h-3.5" /> Entrada
                          </span>
                        ) : (
                          <span className="text-red-700 inline-flex items-center gap-1">
                            <TrendingDown className="w-3.5 h-3.5" /> Saída
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">{m.category}</td>
                      <td className="py-2.5 px-4">{m.description}</td>
                      <td className="py-2.5 px-4 text-slate-600">{m.paymentMethod || '—'}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                          m.type === 'entrada' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {m.type === 'entrada' ? '+' : '-'} {formatBRL(m.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: RELATÓRIO MENSAL & FLUXO DE CAIXA */}
      {tab === 'mensal' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-xs">
              <label className="font-bold text-navy-900">Mês de Referência:</label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>

            <div className="grid grid-cols-3 gap-6 text-xs">
              <div>
                <span className="text-slate-500 block">Entradas no Mês</span>
                <strong className="font-mono text-base text-emerald-700 tabular-nums">{formatBRL(monthEntries)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Saídas no Mês</span>
                <strong className="font-mono text-base text-red-700 tabular-nums">{formatBRL(monthExits)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Resultado Líquido</span>
                <strong className="font-mono text-base text-navy-900 tabular-nums">
                  {formatBRL(monthEntries - monthExits)}
                </strong>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h4 className="text-sm font-bold text-navy-900">Despesas por Categoria no Mês</h4>
            {monthExitsByCategory.length === 0 ? (
              <p className="text-xs text-slate-500">Sem despesas lançadas neste mês.</p>
            ) : (
              <div className="space-y-3">
                {monthExitsByCategory.map(([cat, val]) => {
                  const pct = monthExits > 0 ? Math.round((val / monthExits) * 100) : 0;
                  return (
                    <div key={cat} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-800">{cat}</span>
                        <span className="font-mono font-bold text-navy-900 tabular-nums">
                          {formatBRL(val)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-navy-900 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: RELATÓRIOS GERENCIAIS COMPLETOS */}
      {tab === 'gerencial' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <span className="text-xs text-slate-500">Faturamento Vendas (Mês)</span>
              <p className="text-xl font-mono font-bold text-navy-900 mt-1 tabular-nums">
                {formatBRL(totalSalesMonth)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <span className="text-xs text-slate-500">Valor do Estoque (Venda)</span>
              <p className="text-xl font-mono font-bold text-navy-900 mt-1 tabular-nums">
                {formatBRL(stockValuation.sale)}
              </p>
              <span className="text-[11px] font-mono text-slate-500">Custo: {formatBRL(stockValuation.cost)}</span>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <span className="text-xs text-slate-500">Itens em Estoque Crítico</span>
              <p className="text-xl font-mono font-bold text-red-700 mt-1 tabular-nums">
                {stockValuation.lowCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <span className="text-xs text-slate-500">OS Concluídas · Comissões Pendentes</span>
              <p className="text-xl font-mono font-bold text-navy-900 mt-1 tabular-nums">
                {completedOsCount} OS
              </p>
              <span className="text-[11px] font-mono text-slate-500">
                Pendente: {formatBRL(pendingCommissionsTotal)}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-navy-900">Desempenho de Vendas por Vendedor</h4>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3">Vendedor</th>
                  <th className="py-2.5 px-3 text-right">Qtd Vendas Pagas</th>
                  <th className="py-2.5 px-3 text-right">Total Vendido</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salesBySeller.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">Sem vendas pagas registradas.</td>
                  </tr>
                ) : (
                  salesBySeller.map((row) => (
                    <tr key={row.name}>
                      <td className="py-2.5 px-3 font-semibold">{row.name}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.count}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-navy-900 tabular-nums">
                        {formatBRL(row.total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: DRE & CONTABILIDADE DE CANAIS (MARKETPLACES + LOJA FÍSICA) */}
      {tab === 'contabil' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-xs">
              <label className="font-bold text-navy-900">Mês de Competência:</label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>

            <button
              type="button"
              onClick={handleExportAccountingCsv}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold no-print"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar Contábil (CSV)
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h4 className="text-sm font-bold text-navy-900">
                DRE Consolidada por Canal · {selectedMonth}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Confronto entre faturamento bruto, comissões de marketplace, frete do lojista, repasse líquido e CMV.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy-900 text-white">
                    <th className="py-2.5 px-4">Canal de Venda</th>
                    <th className="py-2.5 px-4 text-right">Pedidos</th>
                    <th className="py-2.5 px-4 text-right">Receita Bruta</th>
                    <th className="py-2.5 px-4 text-right">Taxas & Comissões</th>
                    <th className="py-2.5 px-4 text-right">Fretes Lojista</th>
                    <th className="py-2.5 px-4 text-right">Repasse Líquido</th>
                    <th className="py-2.5 px-4 text-right">CMV (Custo)</th>
                    <th className="py-2.5 px-4 text-right">Margem Contribuição</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {channelDreRows.map((row) => {
                    const marginPct = row.gross > 0 ? ((row.margin / row.gross) * 100).toFixed(1) : '0.0';
                    return (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-bold text-navy-900">{row.label}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.count}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatBRL(row.gross)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                          - {formatBRL(row.fees)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">
                          - {formatBRL(row.shipping)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">
                          {formatBRL(row.net)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          - {formatBRL(row.cogs)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-navy-900">
                          {formatBRL(row.margin)} ({marginPct}%)
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h4 className="text-sm font-bold text-navy-900">
                Pedidos de Marketplaces Contabilizados no Mês ({monthMarketplaceOrders.length})
              </h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Canal · Pedido</th>
                    <th className="py-2.5 px-4 text-right">Bruto</th>
                    <th className="py-2.5 px-4 text-right">Comissão + Taxas</th>
                    <th className="py-2.5 px-4 text-right">Frete Lojista</th>
                    <th className="py-2.5 px-4 text-right">Repasse Líquido</th>
                    <th className="py-2.5 px-4">Conciliação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthMarketplaceOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Nenhum pedido de marketplace contabilizado neste mês.
                      </td>
                    </tr>
                  ) : (
                    monthMarketplaceOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-4 font-mono text-slate-500">{o.orderDate}</td>
                        <td className="py-2.5 px-4 font-semibold text-navy-900">
                          {o.channelLabel} · #{o.orderNumber}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatBRL(o.grossAmount)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                          - {formatBRL(o.marketplaceFeeAmount + o.paymentProcessingFee + o.taxWithheld)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">
                          - {formatBRL(o.sellerShippingCost)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">
                          {formatBRL(o.netPayoutAmount)}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-700">{o.payoutStatus}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
