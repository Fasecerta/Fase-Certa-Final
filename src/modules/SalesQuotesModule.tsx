import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  ShoppingBag,
  Stamp,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpIncrement,
  erpServerTimestamp,
  erpUpdateDoc,
  erpWriteBatch,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import {
  formatBRL,
  formatDateTime,
  formatLocation,
  generateDocId,
  generateSequenceNumber,
} from '../lib/format';
import { Client, LineItem, Product, Quote, Sale, StaffMember } from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

export function SalesQuotesModule({
  products,
  clients,
  staffList,
  quotes,
  sales,
  onToast,
  onPrint,
}: {
  products: Product[];
  clients: Client[];
  staffList: StaffMember[];
  quotes: Quote[];
  sales: Sale[];
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
}) {
  const { currentUserUid, currentUserName, staffProfile, hasPermission } = useAuth();
  const canSell = hasPermission('canSell');
  const canDirectSale = hasPermission('canDirectSale');
  const canSeparate = hasPermission('canSeparateOrders');
  const canCancelReopen = hasPermission('canCancelReopenSale');

  const defaultTab = canSell ? 'orcamentos' : canSeparate ? 'separacao' : 'historico';
  const [tab, setTab] = useState<'orcamentos' | 'nova_venda' | 'separacao' | 'historico'>(defaultTab);

  // Builder compartilhado (Orçamento ou Venda)
  const [builderMode, setBuilderMode] = useState<'quote' | 'sale'>('quote');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [clientNameInput, setClientNameInput] = useState('Consumidor Final');
  const [selectedTechUid, setSelectedTechUid] = useState('');
  const [items, setItems] = useState<LineItem[]>([]);
  const [discount, setDiscount] = useState(0);
  const [notes, setNotes] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [flowType, setFlowType] = useState<'separacao' | 'direta'>('separacao');

  // Adicionar item rápido
  const [pickProductId, setPickProductId] = useState('');
  const [pickQty, setPickQty] = useState(1);
  const [serviceName, setServiceName] = useState('');
  const [servicePrice, setServicePrice] = useState(0);

  // Modal motivo cancelamento/reabertura
  const [actionModal, setActionModal] = useState<{
    sale: Sale;
    mode: 'cancelar' | 'reabrir';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');

  const technicians = useMemo(
    () => staffList.filter((s) => s.active && (s.role === 'tecnico' || s.commissionServicePct > 0)),
    [staffList]
  );

  const pendingSeparationSales = useMemo(
    () => sales.filter((s) => s.status === 'aguardando_separacao'),
    [sales]
  );

  const subtotal = useMemo(() => items.reduce((acc, it) => acc + it.total, 0), [items]);
  const total = Math.max(0, subtotal - (Number(discount) || 0));

  const addProductItem = () => {
    const prod = products.find((p) => p.id === pickProductId);
    if (!prod) return;
    const qty = Math.max(1, Number(pickQty) || 1);
    const next: LineItem = {
      itemType: 'produto',
      productId: prod.id,
      sku: prod.sku,
      name: prod.name,
      brandName: prod.brandName || '',
      location: formatLocation(prod.aisle, prod.shelf, prod.bin),
      unit: prod.unit,
      qty,
      unitPrice: prod.salePrice,
      total: Number((qty * prod.salePrice).toFixed(2)),
    };
    setItems([...items, next]);
    setPickProductId('');
    setPickQty(1);
  };

  const addServiceItem = () => {
    if (!serviceName.trim() || servicePrice <= 0) return;
    const next: LineItem = {
      itemType: 'servico',
      name: serviceName.trim(),
      unit: 'SV',
      qty: 1,
      unitPrice: Number(servicePrice),
      total: Number(servicePrice),
    };
    setItems([...items, next]);
    setServiceName('');
    setServicePrice(0);
  };

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canSell || items.length === 0) return;
    const client = clients.find((c) => c.id === selectedClientId);
    const quoteId = generateDocId('orc');
    const docObj = {
      number: generateSequenceNumber('ORC'),
      clientId: client?.id || '',
      clientName: client?.name || clientNameInput.trim() || 'Consumidor Final',
      clientDocument: client?.document || '',
      clientPhone: client?.phone || '',
      clientAddress: client?.address || '',
      sellerUid: currentUserUid,
      sellerName: currentUserName || 'Vendedor',
      items,
      subtotal: Number(subtotal.toFixed(2)),
      discount: Number(discount) || 0,
      total: Number(total.toFixed(2)),
      notes: notes.trim(),
      validUntil: validUntil || '',
      status: 'aberto',
      convertedSaleId: '',
      createdAt: erpServerTimestamp(),
      updatedAt: erpServerTimestamp(),
    };

    try {
      const batch = erpWriteBatch();
      batch.set(erpDoc('quotes', quoteId), docObj);
      await batch.commit();
      onToast('success', `Orçamento ${docObj.number} salvo e pronto para gerar PDF.`);
      setItems([]);
      setDiscount(0);
      setNotes('');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar orçamento.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `quotes/${quoteId}`);
      }
    }
  };

  const createSaleRecord = async (params: {
    originQuoteId?: string;
    clientObj?: Client;
    fallbackClientName: string;
    saleItems: LineItem[];
    saleSubtotal: number;
    saleDiscount: number;
    saleTotal: number;
    chosenFlow: 'separacao' | 'direta';
  }) => {
    if (!currentUserUid) return;
    const saleId = generateDocId('vnd');
    const tech = staffList.find((s) => s.uid === selectedTechUid);
    const isDirect = params.chosenFlow === 'direta' && canDirectSale;
    const status = isDirect ? 'separado_carimbado' : 'aguardando_separacao';
    const saleNumber = generateSequenceNumber('PED');

    const batch = erpWriteBatch();
    batch.set(erpDoc('sales', saleId), {
      number: saleNumber,
      originQuoteId: params.originQuoteId || '',
      clientId: params.clientObj?.id || '',
      clientName: params.clientObj?.name || params.fallbackClientName || 'Consumidor Final',
      clientDocument: params.clientObj?.document || '',
      sellerUid: currentUserUid,
      sellerName: currentUserName || 'Vendedor',
      technicianUid: tech?.uid || '',
      technicianName: tech?.name || '',
      items: params.saleItems,
      subtotal: Number(params.saleSubtotal.toFixed(2)),
      discount: Number(params.saleDiscount) || 0,
      total: Number(params.saleTotal.toFixed(2)),
      flowType: isDirect ? 'direta' : 'separacao',
      status,
      ...(isDirect
        ? {
            separatedByUid: currentUserUid,
            separatedByName: `${staffProfile?.name || 'Balcão'} (Venda Direta)`,
            separatedAt: new Date().toISOString(),
            stampedCode: `DIR-${saleNumber.slice(-4)}`,
          }
        : {}),
      createdAt: erpServerTimestamp(),
      updatedAt: erpServerTimestamp(),
    });

    for (const item of params.saleItems) {
      if (item.itemType === 'produto' && item.productId) {
        const currentProd = products.find((p) => p.id === item.productId);
        if (currentProd) {
          const nextQty = Math.max(0, currentProd.stockQty - item.qty);
          batch.update(erpDoc('products', item.productId), {
            stockQty: nextQty,
            updatedAt: erpServerTimestamp(),
          });
        }
      }
    }

    if (params.originQuoteId) {
      batch.update(erpDoc('quotes', params.originQuoteId), {
        status: 'convertido',
        convertedSaleId: saleId,
        updatedAt: erpServerTimestamp(),
      });
    }

    await batch.commit();
    return { saleId, saleNumber, status };
  };

  const handleSaveSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canSell || items.length === 0) return;
    const client = clients.find((c) => c.id === selectedClientId);
    try {
      const res = await createSaleRecord({
        clientObj: client,
        fallbackClientName: clientNameInput.trim(),
        saleItems: items,
        saleSubtotal: subtotal,
        saleDiscount: discount,
        saleTotal: total,
        chosenFlow: flowType,
      });
      setItems([]);
      setDiscount(0);
      setNotes('');
      onToast(
        'success',
        res?.status === 'aguardando_separacao'
          ? `Pedido ${res.saleNumber} enviado para fila de separação no estoque.`
          : `Pedido ${res?.saleNumber} liberado diretamente para o Caixa.`
      );
      setTab(res?.status === 'aguardando_separacao' ? 'separacao' : 'historico');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao criar venda.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, 'sales');
      }
    }
  };

  const handleConvertQuote = async (q: Quote, chosenFlow: 'separacao' | 'direta') => {
    if (!canSell) return;
    const client = clients.find((c) => c.id === q.clientId);
    try {
      const res = await createSaleRecord({
        originQuoteId: q.id,
        clientObj: client,
        fallbackClientName: q.clientName,
        saleItems: q.items,
        saleSubtotal: q.subtotal,
        saleDiscount: q.discount,
        saleTotal: q.total,
        chosenFlow,
      });
      onToast('success', `Orçamento ${q.number} convertido no pedido ${res?.saleNumber}.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao converter orçamento.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `quotes/${q.id}`);
      }
    }
  };

  const handleStampSeparation = async (sale: Sale) => {
    if (!currentUserUid || !canSeparate) return;
    const stampCode = `SEP-${Date.now().toString().slice(-5)}`;
    try {
      await erpUpdateDoc(erpDoc('sales', sale.id), {
        status: 'separado_carimbado',
        separatedByUid: currentUserUid,
        separatedByName: currentUserName || 'Estoquista',
        separatedAt: new Date().toISOString(),
        stampedCode: stampCode,
        updatedAt: erpServerTimestamp(),
      });
      onToast('success', `Pedido ${sale.number} carimbado (${stampCode}) e encaminhado ao Caixa!`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao carimbar separação.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
      }
    }
  };

  const handleConfirmSaleAction = async () => {
    if (!actionModal || !canCancelReopen) return;
    const { sale, mode } = actionModal;
    try {
      const batch = erpWriteBatch();
      if (mode === 'cancelar') {
        batch.update(erpDoc('sales', sale.id), {
          status: 'cancelada',
          cancelReason: actionReason.trim() || 'Cancelada pelo operador',
          updatedAt: erpServerTimestamp(),
        });
        if (sale.status !== 'cancelada') {
          for (const item of sale.items) {
            if (item.itemType === 'produto' && item.productId) {
              batch.update(erpDoc('products', item.productId), {
                stockQty: erpIncrement(item.qty),
                updatedAt: erpServerTimestamp(),
              });
            }
          }
        }
        onToast('success', `Venda ${sale.number} cancelada e estoque estornado.`);
      } else {
        batch.update(erpDoc('sales', sale.id), {
          status: 'reaberta',
          reopenReason: actionReason.trim() || 'Reaberta para ajuste no caixa',
          updatedAt: erpServerTimestamp(),
        });
        onToast('success', `Venda ${sale.number} reaberta e disponível no Caixa.`);
      }
      await batch.commit();
      setActionModal(null);
      setActionReason('');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar venda.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
      }
    }
  };

  const saleStatusLabel = (status: Sale['status']) => {
    const map: Record<Sale['status'], { text: string; cls: string }> = {
      aguardando_separacao: { text: 'Aguardando Estoque', cls: 'text-amber-700 bg-amber-50 border-amber-200' },
      separado_carimbado: { text: 'Carimbado · Ir ao Caixa', cls: 'text-navy-900 bg-yellow-100 border-yellow-300' },
      pago: { text: 'Pago', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
      reaberta: { text: 'Reaberta', cls: 'text-blue-700 bg-blue-50 border-blue-200' },
      cancelada: { text: 'Cancelada', cls: 'text-red-700 bg-red-50 border-red-200' },
    };
    return map[status];
  };

  return (
    <div className="space-y-6">
      <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl">
        {[
          { id: 'orcamentos', label: `Orçamentos (${quotes.length})`, icon: FileText, show: canSell },
          { id: 'nova_venda', label: 'Nova Venda / Pedido', icon: ShoppingBag, show: canSell },
          {
            id: 'separacao',
            label: `Separação Estoque (${pendingSeparationSales.length})`,
            icon: Stamp,
            show: canSeparate || canSell,
          },
          { id: 'historico', label: 'Histórico de Vendas', icon: CheckSquare, show: true },
        ]
          .filter((t) => t.show)
          .map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id as typeof tab);
                  if (t.id === 'orcamentos') setBuilderMode('quote');
                  if (t.id === 'nova_venda') setBuilderMode('sale');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
      </div>

      {/* MONTAGEM DE ORÇAMENTO OU NOVA VENDA */}
      {(tab === 'orcamentos' || tab === 'nova_venda') && canSell && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={tab === 'orcamentos' ? handleSaveQuote : handleSaveSale}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-navy-900">
                {tab === 'orcamentos' ? 'Montar Orçamento (PDF / Tabela)' : 'Lançar Venda / Pedido'}
              </h3>
              <span className="text-xs text-slate-500">
                Vendedor: <strong className="text-navy-900">{staffProfile?.name}</strong>
              </span>
            </div>

            {/* Cliente & Técnico */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Selecionar Cliente Cadastrado</label>
                <select
                  value={selectedClientId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedClientId(id);
                    const found = clients.find((c) => c.id === id);
                    if (found) setClientNameInput(found.name);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                >
                  <option value="">Consumidor Avulso / Digitar nome</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.document ? `(${c.document})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nome no Documento</label>
                <input
                  required
                  value={clientNameInput}
                  onChange={(e) => setClientNameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {tab === 'nova_venda' && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Técnico / Eletricista (se houver)</label>
                    <select
                      value={selectedTechUid}
                      onChange={(e) => setSelectedTechUid(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      <option value="">Sem técnico vinculado</option>
                      {technicians.map((t) => (
                        <option key={t.uid} value={t.uid}>
                          {t.name} ({t.specialty || t.role})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Fluxo de Atendimento</label>
                    <select
                      value={flowType}
                      onChange={(e) => setFlowType(e.target.value as 'separacao' | 'direta')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      <option value="separacao">Enviar para Separação no Estoque (Padrão)</option>
                      {canDirectSale && <option value="direta">Venda Direta (Ir direto ao Caixa)</option>}
                    </select>
                  </div>
                </>
              )}

              {tab === 'orcamentos' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Validade do Orçamento</label>
                  <input
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              )}
            </div>

            {/* Adicionar Produto do Estoque */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
              <p className="font-bold text-navy-900">Adicionar Produtos</p>
              <div className="flex flex-wrap gap-2">
                <select
                  value={pickProductId}
                  onChange={(e) => setPickProductId(e.target.value)}
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                >
                  <option value="">Escolha um produto do estoque...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatBRL(p.salePrice)} (Saldo: {p.stockQty} · {formatLocation(p.aisle, p.shelf, p.bin)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  value={pickQty}
                  onChange={(e) => setPickQty(Number(e.target.value))}
                  className="w-20 px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={addProductItem}
                  className="px-4 py-2 rounded-lg bg-navy-900 text-white font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-4 h-4" />
                  Incluir
                </button>
              </div>

              <p className="font-bold text-navy-900 pt-2 border-t border-slate-200">Ou Adicionar Mão de Obra / Serviço</p>
              <div className="flex flex-wrap gap-2">
                <input
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="Ex: Instalação de Câmera Wi-Fi / Quadro Elétrico"
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={servicePrice || ''}
                  onChange={(e) => setServicePrice(Number(e.target.value))}
                  placeholder="Valor R$"
                  className="w-28 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={addServiceItem}
                  className="px-4 py-2 rounded-lg border border-navy-900 text-navy-900 font-bold"
                >
                  + Serviço
                </button>
              </div>
            </div>

            {/* Itens Adicionados */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy-900 text-white">
                    <th className="py-2 px-3">Item</th>
                    <th className="py-2 px-3 text-right">Qtd</th>
                    <th className="py-2 px-3 text-right">Unit.</th>
                    <th className="py-2 px-3 text-right">Total</th>
                    <th className="py-2 px-3 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        Inclua produtos ou serviços acima para montar {builderMode === 'quote' ? 'o orçamento' : 'a venda'}.
                      </td>
                    </tr>
                  ) : (
                    items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-medium">
                          {it.name}
                          <span className="block text-[10px] text-slate-500">
                            {it.itemType === 'servico' ? 'Serviço' : it.location || 'Produto'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{it.qty}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{formatBRL(it.unitPrice)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{formatBRL(it.total)}</td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => setItems(items.filter((_, i) => i !== idx))}
                            className="text-red-500 hover:text-red-700 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Observações (aparece no PDF)</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Prazo de entrega, garantia, condições de instalação..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span className="font-mono tabular-nums">{formatBRL(subtotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Desconto (R$):</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={discount}
                    onChange={(e) => setDiscount(Number(e.target.value))}
                    className="w-24 px-2 py-1 rounded border border-slate-300 text-right font-mono bg-white"
                  />
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold text-navy-900">
                  <span>Total:</span>
                  <span className="font-mono tabular-nums">{formatBRL(total)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={items.length === 0}
                className="px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold disabled:opacity-50"
              >
                {tab === 'orcamentos' ? 'Salvar Orçamento' : 'Finalizar Pedido de Venda'}
              </button>
            </div>
          </form>

          {/* Lista de Orçamentos ao lado */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-navy-900">Orçamentos Recentes</h3>
            <div className="divide-y divide-slate-100 max-h-[650px] overflow-y-auto">
              {quotes.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">Nenhum orçamento salvo.</p>
              ) : (
                quotes.map((q) => (
                  <div key={q.id} className="py-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-navy-900">
                          {q.number} · {q.clientName}
                        </p>
                        <p className="text-slate-500">
                          {formatDateTime(q.createdAt)} · {q.items.length} item(ns) · Status: <strong>{q.status}</strong>
                        </p>
                      </div>
                      <span className="font-mono font-bold text-sm text-navy-900 tabular-nums">
                        {formatBRL(q.total)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onPrint({ kind: 'quote', quote: q })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-navy-900 text-white font-semibold"
                      >
                        <Printer className="w-3.5 h-3.5 text-gold-400" />
                        PDF / Imprimir
                      </button>
                      {q.status !== 'convertido' && q.status !== 'cancelado' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleConvertQuote(q, 'separacao')}
                            className="px-3 py-1.5 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                          >
                            Enviar p/ Estoque
                          </button>
                          {canDirectSale && (
                            <button
                              type="button"
                              onClick={() => handleConvertQuote(q, 'direta')}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold"
                            >
                              Venda Direta
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* FILA DE SEPARAÇÃO NO ESTOQUE */}
      {tab === 'separacao' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-base font-bold text-navy-900">Fila de Separação no Estoque</h3>
            <p className="text-xs text-slate-500">
              Imprima a ordem com o endereçamento nas prateleiras, separe a mercadoria e carimbe para liberar o pagamento no Caixa.
            </p>
          </div>

          {pendingSeparationSales.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Nenhum pedido aguardando separação no momento.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {pendingSeparationSales.map((s) => (
                <div key={s.id} className="border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-bold text-sm text-navy-900">
                        {s.number} · {s.clientName}
                      </p>
                      <p className="text-slate-500">
                        Vendedor: {s.sellerName} · {formatDateTime(s.createdAt)}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-sm text-navy-900 tabular-nums">
                      {formatBRL(s.total)}
                    </span>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                    {s.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between gap-2">
                        <span>
                          <strong className="font-mono text-navy-900">{it.qty}x</strong> {it.name}
                        </span>
                        <span className="font-mono text-slate-600 shrink-0">
                          {it.itemType === 'servico' ? 'Serviço' : it.location || 'Sem end.'}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onPrint({ kind: 'separation', sale: s })}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-navy-900 text-navy-900 font-bold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir Separação
                    </button>
                    {canSeparate && (
                      <button
                        type="button"
                        onClick={() => handleStampSeparation(s)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                      >
                        <Stamp className="w-3.5 h-3.5" />
                        Separar e Carimbar (Enviar ao Caixa)
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* HISTÓRICO DE VENDAS COM REABRIR E CANCELAR */}
      {tab === 'historico' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-100">
            <h3 className="text-base font-bold text-navy-900">Histórico Geral de Vendas &amp; Pedidos</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4">Pedido / Data</th>
                  <th className="py-3 px-4">Cliente</th>
                  <th className="py-3 px-4">Vendedor / Separação</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Nenhuma venda registrada.
                    </td>
                  </tr>
                ) : (
                  sales.map((s) => {
                    const st = saleStatusLabel(s.status);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <p className="font-mono font-bold text-navy-900">{s.number}</p>
                          <p className="text-[11px] text-slate-500">{formatDateTime(s.createdAt)}</p>
                        </td>
                        <td className="py-3 px-4 font-medium">{s.clientName}</td>
                        <td className="py-3 px-4 text-slate-600">
                          {s.sellerName || '—'}
                          {s.stampedCode ? (
                            <span className="block text-[11px] font-mono text-navy-800">
                              Carimbo: {s.stampedCode} ({s.separatedByName})
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${st.cls}`}>
                            {st.text}
                          </span>
                          {s.cancelReason && (
                            <span className="block text-[10px] text-red-600 mt-0.5">{s.cancelReason}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-navy-900 tabular-nums">
                          {formatBRL(s.total)}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onPrint({
                                kind: s.status === 'pago' ? 'non_fiscal' : 'separation',
                                sale: s,
                              })
                            }
                            className="text-navy-900 font-semibold hover:underline"
                          >
                            {s.status === 'pago' ? 'Cupom' : 'Guia'}
                          </button>
                          {canCancelReopen && s.status !== 'cancelada' && (
                            <>
                              {s.status === 'pago' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionModal({ sale: s, mode: 'reabrir' });
                                    setActionReason('');
                                  }}
                                  className="inline-flex items-center gap-0.5 text-blue-700 font-semibold hover:underline"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Reabrir
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setActionModal({ sale: s, mode: 'cancelar' });
                                  setActionReason('');
                                }}
                                className="inline-flex items-center gap-0.5 text-red-700 font-semibold hover:underline"
                              >
                                <XCircle className="w-3 h-3" />
                                Cancelar
                              </button>
                            </>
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
      )}

      {/* MODAL DE REABRIR / CANCELAR VENDA */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h4 className="text-base font-bold text-navy-900">
              {actionModal.mode === 'cancelar'
                ? `Cancelar Venda ${actionModal.sale.number}`
                : `Reabrir Venda ${actionModal.sale.number}`}
            </h4>
            <p className="text-xs text-slate-600">
              {actionModal.mode === 'cancelar'
                ? 'Ao cancelar, os produtos serão estornados automaticamente para o saldo do estoque.'
                : 'A venda voltará para o Caixa como reaberta para alteração de pagamento.'}
            </p>
            <input
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Informe o motivo..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={handleConfirmSaleAction}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold ${
                  actionModal.mode === 'cancelar' ? 'bg-red-600' : 'bg-navy-900'
                }`}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
