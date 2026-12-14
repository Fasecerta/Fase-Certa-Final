import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Copy, Eye, EyeOff, FileCheck, KeyRound, Plus, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  erpUpdateDoc,
  erpWriteBatch,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import {
  formatBRL,
  formatDateOnly,
  generateDocId,
  generateSequenceNumber,
  todayIsoDate,
} from '../lib/format';
import { Client, ServiceOrder, StaffMember } from '../types/erp';

export function ServiceAgendaModule({
  serviceOrders,
  clients,
  staffList,
  onToast,
  onEmitNfse,
}: {
  serviceOrders: ServiceOrder[];
  clients: Client[];
  staffList: StaffMember[];
  onToast: (type: 'success' | 'error', text: string) => void;
  onEmitNfse: (os: ServiceOrder) => void;
}) {
  const { currentUserUid, staffProfile, hasPermission } = useAuth();
  const canManageAll = hasPermission('canManageAllSchedules') || hasPermission('canSell');
  const canEmitFiscal = hasPermission('canEmitFiscal');

  const [showForm, setShowForm] = useState(false);
  const [filterTech, setFilterTech] = useState('');
  const [revealCreds, setRevealCreds] = useState<Record<string, boolean>>({});

  const [form, setForm] = useState({
    clientId: '',
    clientName: '',
    clientPhone: '',
    clientAddress: '',
    technicianUid: '',
    scheduledDate: todayIsoDate(),
    scheduledTime: '09:00',
    serviceType: 'Instalação Elétrica / Automação',
    description: '',
    laborValue: 0,
    partsValue: 0,
  });

  const technicians = useMemo(
    () => staffList.filter((s) => s.active && (s.role === 'tecnico' || s.commissionServicePct > 0 || s.role === 'admin')),
    [staffList]
  );

  const visibleOrders = useMemo(() => {
    return serviceOrders.filter((os) => {
      if (!canManageAll && os.technicianUid !== currentUserUid) return false;
      if (canManageAll && filterTech && os.technicianUid !== filterTech) return false;
      return true;
    });
  }, [serviceOrders, canManageAll, filterTech, currentUserUid]);

  const handleCreateOs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canManageAll) return;
    const client = clients.find((c) => c.id === form.clientId);
    const tech = staffList.find((s) => s.uid === form.technicianUid);
    if (!tech) {
      onToast('error', 'Selecione o eletricista ou técnico responsável.');
      return;
    }

    const osId = generateDocId('os');
    const labor = Math.max(0, Number(form.laborValue) || 0);
    const parts = Math.max(0, Number(form.partsValue) || 0);
    const num = generateSequenceNumber('OS');

    try {
      await erpSetDoc(erpDoc('service_orders', osId), {
        number: num,
        clientId: client?.id || '',
        clientName: client?.name || form.clientName.trim(),
        clientPhone: client?.phone || form.clientPhone.trim(),
        clientAddress: client?.address || form.clientAddress.trim(),
        technicianUid: tech.uid,
        technicianName: tech.name,
        scheduledDate: form.scheduledDate,
        scheduledTime: form.scheduledTime,
        serviceType: form.serviceType.trim(),
        description: form.description.trim(),
        items: [],
        laborValue: labor,
        partsValue: parts,
        totalValue: Number((labor + parts).toFixed(2)),
        status: 'agendada',
        notes: '',
        createdByUid: currentUserUid,
        createdAt: erpServerTimestamp(),
        updatedAt: erpServerTimestamp(),
      });
      setShowForm(false);
      setForm({
        clientId: '',
        clientName: '',
        clientPhone: '',
        clientAddress: '',
        technicianUid: '',
        scheduledDate: todayIsoDate(),
        scheduledTime: '09:00',
        serviceType: 'Instalação Elétrica / Automação',
        description: '',
        laborValue: 0,
        partsValue: 0,
      });
      onToast('success', `Agendamento ${num} criado para ${tech.name}.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao criar agendamento.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `service_orders/${osId}`);
      }
    }
  };

  const handleStatusChange = async (os: ServiceOrder, nextStatus: ServiceOrder['status']) => {
    if (!currentUserUid) return;
    try {
      const batch = erpWriteBatch();
      batch.update(erpDoc('service_orders', os.id), {
        status: nextStatus,
        updatedAt: erpServerTimestamp(),
      });

      if (nextStatus === 'concluida' && os.status !== 'concluida') {
        const tech = staffList.find((s) => s.uid === os.technicianUid);
        const pct = tech?.commissionServicePct || 0;
        const base = os.laborValue > 0 ? os.laborValue : os.totalValue;
        if (tech && pct > 0 && base > 0) {
          const commAmt = Number(((base * pct) / 100).toFixed(2));
          batch.set(erpDoc('commissions', generateDocId('com')), {
            employeeUid: tech.uid,
            employeeName: tech.name,
            sourceType: 'servico',
            sourceId: os.id,
            sourceLabel: `OS ${os.number} · ${os.serviceType}`,
            baseAmount: base,
            ratePct: pct,
            amount: commAmt,
            status: 'pendente',
            createdByUid: currentUserUid,
            createdAt: erpServerTimestamp(),
          });
        }
      }

      await batch.commit();
      onToast(
        'success',
        nextStatus === 'concluida'
          ? `OS ${os.number} concluída e comissão registrada!`
          : `Status da OS ${os.number} atualizado.`
      );
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar OS.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `service_orders/${os.id}`);
      }
    }
  };

  const handleSaveNotes = async (os: ServiceOrder, newNotes: string) => {
    try {
      await erpUpdateDoc(erpDoc('service_orders', os.id), {
        notes: newNotes,
        updatedAt: erpServerTimestamp(),
      });
      onToast('success', 'Anotação técnica salva.');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar anotação.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `service_orders/${os.id}`);
      }
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-navy-900">
            {canManageAll ? 'Agenda de Serviços & Instalações' : `Minha Agenda de Serviços — ${staffProfile?.name}`}
          </h3>
          <p className="text-xs text-slate-500">
            {canManageAll
              ? 'Agende instalações e manutenções vinculando eletricistas/técnicos e clientes.'
              : 'Visualização exclusiva das suas ordens de serviço agendadas.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageAll && (
            <>
              <select
                value={filterTech}
                onChange={(e) => setFilterTech(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              >
                <option value="">Todos os técnicos</option>
                {technicians.map((t) => (
                  <option key={t.uid} value={t.uid}>{t.name}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowForm(!showForm)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs"
              >
                <Plus className="w-4 h-4" />
                Agendar Serviço (OS)
              </button>
            </>
          )}
        </div>
      </div>

      {showForm && canManageAll && (
        <form onSubmit={handleCreateOs} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <h4 className="text-sm font-bold text-navy-900 border-b border-slate-100 pb-2">
            Novo Agendamento de Serviço
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cliente *</label>
              <select
                value={form.clientId}
                onChange={(e) => {
                  const c = clients.find((item) => item.id === e.target.value);
                  setForm({
                    ...form,
                    clientId: e.target.value,
                    clientName: c?.name || '',
                    clientPhone: c?.phone || '',
                    clientAddress: c?.address || '',
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="">Avulso / Digitar abaixo</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nome do Cliente *</label>
              <input
                required
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Eletricista / Técnico *</label>
              <select
                required
                value={form.technicianUid}
                onChange={(e) => setForm({ ...form, technicianUid: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="">Selecione...</option>
                {technicians.map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.name} ({t.specialty || t.role})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Data *</label>
              <input
                type="date"
                required
                value={form.scheduledDate}
                onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Horário</label>
              <input
                type="time"
                value={form.scheduledTime}
                onChange={(e) => setForm({ ...form, scheduledTime: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Tipo de Serviço *</label>
              <input
                required
                value={form.serviceType}
                onChange={(e) => setForm({ ...form, serviceType: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Endereço da Instalação</label>
              <input
                value={form.clientAddress}
                onChange={(e) => setForm({ ...form, clientAddress: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mão de Obra (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.laborValue}
                  onChange={(e) => setForm({ ...form, laborValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Materiais (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.partsValue}
                  onChange={(e) => setForm({ ...form, partsValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
            </div>
            <div className="md:col-span-3">
              <label className="block font-semibold text-slate-700 mb-1">Descrição do Serviço</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-slate-600 font-semibold">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-navy-900 text-white font-bold">
              Confirmar Agendamento
            </button>
          </div>
        </form>
      )}

      {/* Lista de Ordens de Serviço */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {visibleOrders.length === 0 ? (
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            Nenhum serviço agendado encontrado.
          </div>
        ) : (
          visibleOrders.map((os) => {
            const linkedClient = clients.find((c) => c.id === os.clientId);
            const showCreds = Boolean(revealCreds[os.id]);
            return (
              <div key={os.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-navy-900 font-bold text-sm">
                      <Wrench className="w-4 h-4 text-gold-500" />
                      {os.number} · {os.serviceType}
                    </div>
                    <p className="text-slate-600 mt-0.5">
                      Cliente: <strong className="text-slate-900">{os.clientName}</strong>
                      {os.clientPhone ? ` · ${os.clientPhone}` : ''}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-sm text-navy-900 tabular-nums shrink-0">
                    {formatBRL(os.totalValue)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-navy-900">
                    <Calendar className="w-3.5 h-3.5" />
                    {formatDateOnly(os.scheduledDate)} {os.scheduledTime || ''}
                  </span>
                  <span>·</span>
                  <span>Técnico: <strong>{os.technicianName}</strong></span>
                  <span>·</span>
                  <span>Status: <strong className="uppercase">{os.status.replace('_', ' ')}</strong></span>
                </div>

                {os.clientAddress && <p className="text-slate-600">Local: {os.clientAddress}</p>}
                {os.description && <p className="text-slate-700 leading-relaxed">{os.description}</p>}

                {/* Dados de Automação do Cliente disponíveis para o Técnico em campo */}
                {linkedClient && (linkedClient.automationEmail || linkedClient.automationPlatform) && (
                  <div className="p-3 rounded-lg bg-amber-50/60 border border-amber-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-navy-900 inline-flex items-center gap-1">
                        <KeyRound className="w-3.5 h-3.5" />
                        Automação: {linkedClient.automationPlatform || 'Sistema do Cliente'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealCreds({ ...revealCreds, [os.id]: !showCreds })}
                        className="text-[11px] font-semibold text-navy-900 inline-flex items-center gap-1"
                      >
                        {showCreds ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                        {showCreds ? 'Ocultar' : 'Ver senha'}
                      </button>
                    </div>
                    {linkedClient.automationEmail && (
                      <div className="flex items-center justify-between">
                        <span className="font-mono">{linkedClient.automationEmail}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(linkedClient.automationEmail || '');
                            onToast('success', 'E-mail copiado.');
                          }}
                          className="p-1 text-slate-600"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {linkedClient.automationPassword && (
                      <p className="font-mono">
                        Senha: {showCreds ? linkedClient.automationPassword : '••••••••'}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap gap-2">
                    {os.status === 'agendada' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(os, 'em_andamento')}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-navy-900 text-white font-semibold"
                      >
                        Iniciar Atendimento
                      </button>
                    )}
                    {(os.status === 'agendada' || os.status === 'em_andamento') && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(os, 'concluida')}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Concluir Serviço
                      </button>
                    )}
                    {os.status === 'concluida' && !os.fiscalInvoiceId && canEmitFiscal && (
                      <button
                        type="button"
                        onClick={() => onEmitNfse(os)}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-navy-900 text-navy-900 font-bold inline-flex items-center gap-1"
                      >
                        <FileCheck className="w-4 h-4" />
                        Emitir NFS-e
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const val = window.prompt('Observações técnicas da OS:', os.notes || '');
                      if (val !== null) void handleSaveNotes(os, val);
                    }}
                    className="text-slate-600 hover:text-navy-900 font-semibold underline"
                  >
                    Observação técnica
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
