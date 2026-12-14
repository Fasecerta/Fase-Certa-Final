import React, { useMemo, useState } from 'react';
import { Award, Banknote, PackageMinus, Printer } from 'lucide-react';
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
import { Advance, Commission, Product, StaffMember } from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

export function CommissionsAdvancesModule({
  commissions,
  advances,
  products,
  staffList,
  onToast,
  onPrint,
}: {
  commissions: Commission[];
  advances: Advance[];
  products: Product[];
  staffList: StaffMember[];
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
}) {
  const { currentUserUid, currentUserName, hasPermission } = useAuth();
  const canFinancial = hasPermission('canAccessFinancial');
  const canViewAll = hasPermission('canViewAllStaffRecords') || canFinancial;

  const [tab, setTab] = useState<'comissoes' | 'vales'>('comissoes');
  const [selectedEmployeeUid, setSelectedEmployeeUid] = useState('');

  // Abate em Produto
  const [deductEmpUid, setDeductEmpUid] = useState('');
  const [deductProductId, setDeductProductId] = useState('');
  const [deductQty, setDeductQty] = useState(1);

  // Novo Vale
  const [advEmpUid, setAdvEmpUid] = useState('');
  const [advAmount, setAdvAmount] = useState(0);
  const [advReason, setAdvReason] = useState('');
  const [registerCashOut, setRegisterCashOut] = useState(true);

  const visibleCommissions = useMemo(() => {
    return commissions.filter((c) => {
      if (!canViewAll) return c.employeeUid === currentUserUid;
      if (selectedEmployeeUid) return c.employeeUid === selectedEmployeeUid;
      return true;
    });
  }, [commissions, canViewAll, selectedEmployeeUid, currentUserUid]);

  const visibleAdvances = useMemo(() => {
    return advances.filter((a) => {
      if (!canViewAll) return a.employeeUid === currentUserUid;
      if (selectedEmployeeUid) return a.employeeUid === selectedEmployeeUid;
      return true;
    });
  }, [advances, canViewAll, selectedEmployeeUid, currentUserUid]);

  // Saldo de comissão agrupado por colaborador
  const balancesByEmployee = useMemo(() => {
    const map: Record<string, { name: string; totalEarned: number; totalDeducted: number; net: number }> = {};
    for (const c of visibleCommissions) {
      if (!map[c.employeeUid]) {
        map[c.employeeUid] = { name: c.employeeName, totalEarned: 0, totalDeducted: 0, net: 0 };
      }
      if (c.amount >= 0) {
        map[c.employeeUid].totalEarned += c.amount;
      } else {
        map[c.employeeUid].totalDeducted += Math.abs(c.amount);
      }
      map[c.employeeUid].net += c.amount;
    }
    return map;
  }, [visibleCommissions]);

  const handleDeductInProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canFinancial) return;
    const emp = staffList.find((s) => s.uid === deductEmpUid);
    const prod = products.find((p) => p.id === deductProductId);
    if (!emp || !prod) return;
    const qty = Math.max(1, Number(deductQty) || 1);
    const totalValue = Number((prod.salePrice * qty).toFixed(2));

    try {
      const batch = erpWriteBatch();
      const commId = generateDocId('com');
      batch.set(erpDoc('commissions', commId), {
        employeeUid: emp.uid,
        employeeName: emp.name,
        sourceType: 'abate_produto',
        sourceId: prod.id,
        sourceLabel: `Abate em produto: ${qty}x ${prod.name}`,
        baseAmount: totalValue,
        ratePct: 0,
        amount: -totalValue,
        deductedProductId: prod.id,
        deductedProductName: prod.name,
        deductedQty: qty,
        status: 'abatido',
        createdByUid: currentUserUid,
        createdAt: erpServerTimestamp(),
      });

      batch.update(erpDoc('products', prod.id), {
        stockQty: Math.max(0, prod.stockQty - qty),
        updatedAt: erpServerTimestamp(),
      });

      await batch.commit();
      setDeductProductId('');
      setDeductQty(1);
      onToast(
        'success',
        `Abate de ${formatBRL(totalValue)} registrado para ${emp.name} com baixa no estoque!`
      );
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao abater comissão.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'commissions');
      }
    }
  };

  const handleCreateAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canFinancial) return;
    const emp = staffList.find((s) => s.uid === advEmpUid);
    const amt = Number(advAmount) || 0;
    if (!emp || amt <= 0) return;

    const advId = generateDocId('vale');
    const receiptNum = generateSequenceNumber('VALE');
    try {
      const batch = erpWriteBatch();
      batch.set(erpDoc('advances', advId), {
        employeeUid: emp.uid,
        employeeName: emp.name,
        amount: amt,
        reason: advReason.trim() || 'Adiantamento salarial',
        receiptNumber: receiptNum,
        status: 'pago',
        paidByUid: currentUserUid,
        paidByName: currentUserName || 'Financeiro',
        receiptSigned: false,
        createdAt: erpServerTimestamp(),
      });

      if (registerCashOut) {
        batch.set(erpDoc('cash_movements', generateDocId('mov')), {
          type: 'saida',
          category: 'Vale / Adiantamento',
          description: `Vale ${receiptNum} - ${emp.name}`,
          amount: amt,
          paymentMethod: 'Dinheiro/Pix',
          referenceId: advId,
          sessionDate: todayIsoDate(),
          createdByUid: currentUserUid,
          createdByName: currentUserName || 'Financeiro',
          createdAt: erpServerTimestamp(),
        });
      }

      await batch.commit();
      setAdvAmount(0);
      setAdvReason('');
      onToast('success', `Vale ${receiptNum} registrado! Imprima o comprovante para assinatura.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao registrar vale.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `advances/${advId}`);
      }
    }
  };

  const handleToggleSigned = async (adv: Advance) => {
    if (!canFinancial) return;
    try {
      await erpUpdateDoc(erpDoc('advances', adv.id), {
        receiptSigned: !adv.receiptSigned,
      });
      onToast('success', 'Status de assinatura do vale atualizado.');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar vale.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `advances/${adv.id}`);
      }
    }
  };

  const handleMarkCommissionPaid = async (c: Commission) => {
    if (!canFinancial) return;
    try {
      await erpUpdateDoc(erpDoc('commissions', c.id), { status: 'pago' });
      onToast('success', 'Comissão marcada como paga.');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar comissão.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `commissions/${c.id}`);
      }
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('comissoes')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold ${
              tab === 'comissoes' ? 'bg-navy-900 text-white' : 'text-slate-700'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            {canViewAll ? 'Comissões & Abate em Produto' : 'Minhas Comissões'}
          </button>
          <button
            type="button"
            onClick={() => setTab('vales')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold ${
              tab === 'vales' ? 'bg-navy-900 text-white' : 'text-slate-700'
            }`}
          >
            <Banknote className="w-3.5 h-3.5" />
            {canViewAll ? 'Vales & Recibos Assinados' : 'Meus Vales'}
          </button>
        </div>

        {canViewAll && (
          <select
            value={selectedEmployeeUid}
            onChange={(e) => setSelectedEmployeeUid(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
          >
            <option value="">Todos os colaboradores</option>
            {staffList.map((s) => (
              <option key={s.uid} value={s.uid}>{s.name}</option>
            ))}
          </select>
        )}
      </div>

      {/* TAB COMISSÕES & ABATE EM PRODUTO */}
      {tab === 'comissoes' && (
        <div className="space-y-5">
          {/* Resumo de Saldos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Object.entries(balancesByEmployee).map(([uid, info]) => (
              <div key={uid} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 text-xs">
                <p className="font-bold text-sm text-navy-900">{info.name}</p>
                <div className="flex justify-between text-slate-600">
                  <span>Comissões geradas:</span>
                  <span className="font-mono tabular-nums">{formatBRL(info.totalEarned)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Abates em produto:</span>
                  <span className="font-mono tabular-nums text-red-700">- {formatBRL(info.totalDeducted)}</span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-100 font-bold text-navy-900">
                  <span>Saldo Líquido:</span>
                  <span className="font-mono text-sm tabular-nums">{formatBRL(info.net)}</span>
                </div>
              </div>
            ))}
          </div>

          {canFinancial && (
            <form
              onSubmit={handleDeductInProduct}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
            >
              <h4 className="text-sm font-bold text-navy-900 flex items-center gap-2">
                <PackageMinus className="w-4 h-4 text-gold-500" />
                Abater Comissão em Produto da Loja
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  required
                  value={deductEmpUid}
                  onChange={(e) => setDeductEmpUid(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Colaborador...</option>
                  {staffList.map((s) => (
                    <option key={s.uid} value={s.uid}>{s.name}</option>
                  ))}
                </select>
                <select
                  required
                  value={deductProductId}
                  onChange={(e) => setDeductProductId(e.target.value)}
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Produto retirado da loja...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatBRL(p.salePrice)} (Estoque: {p.stockQty})
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    value={deductQty}
                    onChange={(e) => setDeductQty(Number(e.target.value))}
                    className="w-20 px-2 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                  <button
                    type="submit"
                    className="flex-1 px-3 py-2 rounded-lg bg-navy-900 text-white font-bold"
                  >
                    Abater
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4">Data</th>
                    <th className="py-3 px-4">Colaborador</th>
                    <th className="py-3 px-4">Origem / Descrição</th>
                    <th className="py-3 px-4 text-right">%</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleCommissions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Nenhuma comissão lançada ainda.
                      </td>
                    </tr>
                  ) : (
                    visibleCommissions.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-4 font-mono text-slate-500">{formatDateTime(c.createdAt)}</td>
                        <td className="py-2.5 px-4 font-semibold">{c.employeeName}</td>
                        <td className="py-2.5 px-4">{c.sourceLabel}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{c.ratePct}%</td>
                        <td className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${c.amount < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                          {formatBRL(c.amount)}
                        </td>
                        <td className="py-2.5 px-4 uppercase font-semibold">{c.status}</td>
                        <td className="py-2.5 px-4 text-right">
                          {canFinancial && c.status === 'pendente' && (
                            <button
                              type="button"
                              onClick={() => handleMarkCommissionPaid(c)}
                              className="text-navy-900 font-semibold hover:underline"
                            >
                              Marcar paga
                            </button>
                          )}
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

      {/* TAB VALES & COMPROVANTE COM ASSINATURA */}
      {tab === 'vales' && (
        <div className="space-y-5">
          {canFinancial && (
            <form onSubmit={handleCreateAdvance} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
              <h4 className="text-sm font-bold text-navy-900">Lançar Novo Vale (Financeiro)</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <select
                  required
                  value={advEmpUid}
                  onChange={(e) => setAdvEmpUid(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Colaborador...</option>
                  {staffList.map((s) => (
                    <option key={s.uid} value={s.uid}>{s.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={advAmount || ''}
                  onChange={(e) => setAdvAmount(Number(e.target.value))}
                  placeholder="Valor (R$)"
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  required
                  value={advReason}
                  onChange={(e) => setAdvReason(e.target.value)}
                  placeholder="Motivo do vale (ex: Adiantamento quinzenal)"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={registerCashOut}
                    onChange={(e) => setRegisterCashOut(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Registrar saída automática no fluxo de caixa de hoje
                </label>
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                >
                  Lançar Vale
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4">Recibo / Data</th>
                    <th className="py-3 px-4">Colaborador</th>
                    <th className="py-3 px-4">Motivo</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4">Assinatura</th>
                    <th className="py-3 px-4 text-right">Comprovante</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleAdvances.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Nenhum vale registrado.
                      </td>
                    </tr>
                  ) : (
                    visibleAdvances.map((adv) => (
                      <tr key={adv.id}>
                        <td className="py-3 px-4 font-mono">
                          <span className="font-bold text-navy-900">{adv.receiptNumber}</span>
                          <span className="block text-[10px] text-slate-500">{formatDateTime(adv.createdAt)}</span>
                        </td>
                        <td className="py-3 px-4 font-semibold">{adv.employeeName}</td>
                        <td className="py-3 px-4">{adv.reason}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-navy-900 tabular-nums">
                          {formatBRL(adv.amount)}
                        </td>
                        <td className="py-3 px-4">
                          {canFinancial ? (
                            <button
                              type="button"
                              onClick={() => handleToggleSigned(adv)}
                              className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                                adv.receiptSigned
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-amber-50 border-amber-200 text-amber-800'
                              }`}
                            >
                              {adv.receiptSigned ? 'Assinado' : 'Aguardando Assinatura'}
                            </button>
                          ) : (
                            <span>{adv.receiptSigned ? 'Assinado' : 'Pendente'}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onPrint({ kind: 'advance_receipt', advance: adv })}
                            className="inline-flex items-center gap-1 text-navy-900 font-bold hover:underline"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Imprimir Recibo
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
    </div>
  );
}
