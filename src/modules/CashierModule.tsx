import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  FileCheck,
  Lock,
  Printer,
  Receipt,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpUpdateDoc,
  erpWriteBatch,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import {
  formatBRL,
  formatDateTime,
  generateDocId,
  generateSequenceNumber,
  todayIsoDate,
} from '../lib/format';
import { CashMovement, CashSession, Sale, StaffMember } from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

export function CashierModule({
  sales,
  staffList,
  cashMovements,
  cashSessions,
  onToast,
  onPrint,
  onEmitGeneralNfe,
}: {
  sales: Sale[];
  staffList: StaffMember[];
  cashMovements: CashMovement[];
  cashSessions: CashSession[];
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
  onEmitGeneralNfe: (selectedSales: Sale[]) => void;
}) {
  const { currentUserUid, currentUserName, hasPermission } = useAuth();
  const canCashier = hasPermission('canAccessCashier');
  const canReconcile = hasPermission('canReconcileCashier');
  const canEmitFiscal = hasPermission('canEmitFiscal');

  const [tab, setTab] = useState<'receber' | 'conciliacao'>('receber');
  const [paymentMethods, setPaymentMethods] = useState<Record<string, string>>({});
  const [selectedForGeneralNfe, setSelectedForGeneralNfe] = useState<Record<string, boolean>>({});

  // Conciliação
  const today = todayIsoDate();
  const [openingBalance, setOpeningBalance] = useState(0);
  const [countedBalance, setCountedBalance] = useState(0);
  const [sessionNotes, setSessionNotes] = useState('');

  const readyToPay = useMemo(
    () => sales.filter((s) => s.status === 'separado_carimbado' || s.status === 'reaberta'),
    [sales]
  );

  const paidWithoutNfe = useMemo(
    () => sales.filter((s) => s.status === 'pago' && !s.fiscalInvoiceId),
    [sales]
  );

  const todaySession = useMemo(
    () => cashSessions.find((cs) => cs.sessionDate === today),
    [cashSessions, today]
  );

  const todayMovements = useMemo(
    () => cashMovements.filter((m) => m.sessionDate === today),
    [cashMovements, today]
  );

  const todayEntries = useMemo(
    () => todayMovements.filter((m) => m.type === 'entrada').reduce((acc, m) => acc + m.amount, 0),
    [todayMovements]
  );

  const todayExits = useMemo(
    () => todayMovements.filter((m) => m.type === 'saida').reduce((acc, m) => acc + m.amount, 0),
    [todayMovements]
  );

  const expectedBalance = (todaySession?.openingBalance || 0) + todayEntries - todayExits;

  const handleReceivePayment = async (sale: Sale) => {
    if (!currentUserUid || !canCashier) return;
    const method = paymentMethods[sale.id] || 'Pix';
    const receiptNum = generateSequenceNumber('CNF');

    try {
      const batch = erpWriteBatch();
      batch.update(erpDoc('sales', sale.id), {
        status: 'pago',
        paymentMethod: method,
        amountPaid: sale.total,
        paidByUid: currentUserUid,
        paidAt: new Date().toISOString(),
        nonFiscalReceiptNumber: receiptNum,
        updatedAt: erpServerTimestamp(),
      });

      if (sale.status !== 'reaberta') {
        const movId = generateDocId('mov');
        batch.set(erpDoc('cash_movements', movId), {
          type: 'entrada',
          category: 'Venda de Balcão / Pedido',
          description: `Recebimento ${sale.number} (${sale.clientName})`,
          amount: sale.total,
          paymentMethod: method,
          referenceId: sale.id,
          sessionDate: today,
          createdByUid: currentUserUid,
          createdByName: currentUserName || 'Caixa',
          createdAt: erpServerTimestamp(),
        });

        const seller = staffList.find((st) => st.uid === sale.sellerUid);
        if (seller && seller.commissionSalePct > 0) {
          const commAmt = Number(((sale.total * seller.commissionSalePct) / 100).toFixed(2));
          if (commAmt > 0) {
            batch.set(erpDoc('commissions', generateDocId('com')), {
              employeeUid: seller.uid,
              employeeName: seller.name,
              sourceType: 'venda',
              sourceId: sale.id,
              sourceLabel: `Venda ${sale.number} (${sale.clientName})`,
              baseAmount: sale.total,
              ratePct: seller.commissionSalePct,
              amount: commAmt,
              status: 'pendente',
              createdByUid: currentUserUid,
              createdAt: erpServerTimestamp(),
            });
          }
        }

        if (sale.technicianUid) {
          const tech = staffList.find((st) => st.uid === sale.technicianUid);
          if (tech && tech.commissionServicePct > 0) {
            const techAmt = Number(((sale.total * tech.commissionServicePct) / 100).toFixed(2));
            if (techAmt > 0) {
              batch.set(erpDoc('commissions', generateDocId('com')), {
                employeeUid: tech.uid,
                employeeName: tech.name,
                sourceType: 'venda',
                sourceId: sale.id,
                sourceLabel: `Indicação/Execução ${sale.number}`,
                baseAmount: sale.total,
                ratePct: tech.commissionServicePct,
                amount: techAmt,
                status: 'pendente',
                createdByUid: currentUserUid,
                createdAt: erpServerTimestamp(),
              });
            }
          }
        }
      }

      await batch.commit();
      onToast('success', `Pagamento registrado! Cupom Não Fiscal ${receiptNum} gerado.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao registrar recebimento.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `sales/${sale.id}`);
      }
    }
  };

  const handleOpenCashSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canCashier) return;
    const sessId = `sess_${today}`;
    try {
      const batch = erpWriteBatch();
      batch.set(erpDoc('cash_sessions', sessId), {
        sessionDate: today,
        openedByUid: currentUserUid,
        openedByName: currentUserName || 'Caixa',
        openingBalance: Number(openingBalance) || 0,
        expectedBalance: Number(openingBalance) || 0,
        status: 'aberto',
        createdAt: erpServerTimestamp(),
        updatedAt: erpServerTimestamp(),
      });
      await batch.commit();
      onToast('success', 'Caixa aberto para o dia de hoje.');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao abrir caixa.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `cash_sessions/${sessId}`);
      }
    }
  };

  const handleCloseReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canReconcile || !todaySession) return;
    const diff = Number((countedBalance - expectedBalance).toFixed(2));
    try {
      await erpUpdateDoc(erpDoc('cash_sessions', todaySession.id), {
        expectedBalance: Number(expectedBalance.toFixed(2)),
        countedBalance: Number(countedBalance) || 0,
        difference: diff,
        status: 'conciliado',
        notes: sessionNotes.trim(),
        closedByUid: currentUserUid,
        updatedAt: erpServerTimestamp(),
      });
      onToast('success', `Caixa conciliado! Diferença apurada: ${formatBRL(diff)}.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao conciliar caixa.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `cash_sessions/${todaySession.id}`);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="inline-flex gap-1 p-1 bg-slate-200/70 rounded-xl">
        <button
          type="button"
          onClick={() => setTab('receber')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            tab === 'receber' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white/70'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          Recebimento &amp; Cupom ({readyToPay.length})
        </button>
        {canReconcile && (
          <button
            type="button"
            onClick={() => setTab('conciliacao')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'conciliacao' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white/70'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Conciliação de Caixa
          </button>
        )}
      </div>

      {tab === 'receber' && (
        <div className="space-y-6">
          {/* Pedidos Separados e Carimbados aguardando pagamento */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-navy-900">Pedidos Prontos para Pagamento</h3>
              <p className="text-xs text-slate-500">
                Pedidos já separados e carimbados pelo estoque (ou vendas diretas/reabertas).
              </p>
            </div>

            {readyToPay.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                Nenhum pedido aguardando recebimento no Caixa.
              </p>
            ) : (
              <div className="space-y-3">
                {readyToPay.map((s) => (
                  <div
                    key={s.id}
                    className="border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 text-xs">
                      <p className="font-bold text-sm text-navy-900">
                        {s.number} · {s.clientName}
                      </p>
                      <p className="text-slate-600">
                        Vendedor: {s.sellerName} ·{' '}
                        {s.stampedCode ? (
                          <span className="font-mono font-semibold text-navy-800">
                            Carimbo Estoque: {s.stampedCode} ({s.separatedByName})
                          </span>
                        ) : (
                          'Reaberta'
                        )}
                      </p>
                      <p className="text-slate-500">
                        {s.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <span className="text-lg font-mono font-bold text-navy-900 tabular-nums">
                        {formatBRL(s.total)}
                      </span>
                      <select
                        value={paymentMethods[s.id] || 'Pix'}
                        onChange={(e) => setPaymentMethods({ ...paymentMethods, [s.id]: e.target.value })}
                        className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                      >
                        <option value="Pix">Pix</option>
                        <option value="Dinheiro">Dinheiro</option>
                        <option value="Cartão de Crédito">Cartão de Crédito</option>
                        <option value="Cartão de Débito">Cartão de Débito</option>
                        <option value="Boleto / Crediário">Boleto / Crediário</option>
                      </select>
                      <button
                        type="button"
                        disabled={!canCashier}
                        onClick={() => handleReceivePayment(s)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Receber e Gerar Cupom
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cupons Não Fiscais Pagos & Emissão de Nota Fiscal Geral */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-navy-900">
                  Cupons Não Fiscais &amp; Nota Fiscal Geral
                </h3>
                <p className="text-xs text-slate-500">
                  Imprima o cupom não fiscal ou selecione uma ou mais vendas pagas para emitir uma Nota Fiscal Geral consolidada.
                </p>
              </div>
              {canEmitFiscal && (
                <button
                  type="button"
                  disabled={!Object.values(selectedForGeneralNfe).some(Boolean)}
                  onClick={() => {
                    const selected = paidWithoutNfe.filter((s) => selectedForGeneralNfe[s.id]);
                    if (selected.length) onEmitGeneralNfe(selected);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold disabled:opacity-40"
                >
                  <FileCheck className="w-4 h-4 text-gold-400" />
                  Emitir NF-e Geral dos Selecionados
                </button>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 w-10">Sel.</th>
                    <th className="py-2.5 px-3">Cupom / Pedido</th>
                    <th className="py-2.5 px-3">Cliente</th>
                    <th className="py-2.5 px-3">Pagamento</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-right">Cupom</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paidWithoutNfe.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Nenhuma venda paga aguardando nota fiscal geral.
                      </td>
                    </tr>
                  ) : (
                    paidWithoutNfe.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedForGeneralNfe[s.id])}
                            onChange={(e) =>
                              setSelectedForGeneralNfe({
                                ...selectedForGeneralNfe,
                                [s.id]: e.target.checked,
                              })
                            }
                            className="rounded border-slate-300"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          <span className="font-bold text-navy-900">{s.nonFiscalReceiptNumber || s.number}</span>
                          <span className="block text-[10px] text-slate-500">{formatDateTime(s.paidAt || s.createdAt)}</span>
                        </td>
                        <td className="py-2.5 px-3 font-medium">{s.clientName}</td>
                        <td className="py-2.5 px-3 text-slate-600">{s.paymentMethod || '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-navy-900 tabular-nums">
                          {formatBRL(s.total)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onPrint({ kind: 'non_fiscal', sale: s })}
                            className="inline-flex items-center gap-1 text-navy-900 font-semibold hover:underline"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Cupom Não Fiscal
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONCILIAÇÃO DE CAIXA */}
      {tab === 'conciliacao' && canReconcile && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-bold text-navy-900">Conciliação Diária de Caixa</h3>
              <p className="text-xs text-slate-500">Data de referência: {today}</p>
            </div>
            <Receipt className="w-5 h-5 text-navy-900" />
          </div>

          {!todaySession ? (
            <form onSubmit={handleOpenCashSession} className="max-w-md space-y-3 text-xs">
              <p className="text-slate-600">O caixa de hoje ainda não foi aberto. Informe o saldo inicial (troco em gaveta):</p>
              <input
                type="number"
                step="0.01"
                min="0"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-navy-900 text-white font-bold"
              >
                Abrir Caixa de Hoje
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500">Abertura</span>
                  <p className="text-base font-mono font-bold text-navy-900 mt-1 tabular-nums">
                    {formatBRL(todaySession.openingBalance)}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500">Entradas Hoje</span>
                  <p className="text-base font-mono font-bold text-emerald-700 mt-1 tabular-nums">
                    + {formatBRL(todayEntries)}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500">Saídas Hoje</span>
                  <p className="text-base font-mono font-bold text-red-700 mt-1 tabular-nums">
                    - {formatBRL(todayExits)}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-navy-900 text-white">
                  <span className="text-slate-300">Saldo Esperado</span>
                  <p className="text-base font-mono font-bold text-gold-400 mt-1 tabular-nums">
                    {formatBRL(expectedBalance)}
                  </p>
                </div>
              </div>

              {todaySession.status === 'aberto' ? (
                <form onSubmit={handleCloseReconcile} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2 border-t border-slate-100">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Valor Conferido (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={countedBalance}
                      onChange={(e) => setCountedBalance(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Observações da Conciliação</label>
                    <input
                      value={sessionNotes}
                      onChange={(e) => setSessionNotes(e.target.value)}
                      placeholder="Ex: Tudo conferido com extrato Pix"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      className="w-full py-2.5 px-4 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                    >
                      Fechar e Conciliar Caixa
                    </button>
                  </div>
                </form>
              ) : (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  <strong>Caixa Conciliado:</strong> Conferido {formatBRL(todaySession.countedBalance || 0)} · Diferença{' '}
                  <span className="font-mono font-bold">{formatBRL(todaySession.difference || 0)}</span>
                  {todaySession.notes ? ` · ${todaySession.notes}` : ''}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
