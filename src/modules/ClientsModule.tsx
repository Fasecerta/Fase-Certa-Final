import React, { useMemo, useState } from 'react';
import { Copy, Eye, EyeOff, KeyRound, Plus, Search, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  erpUpdateDoc,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import { generateDocId } from '../lib/format';
import { Client } from '../types/erp';

export function ClientsModule({
  clients,
  onToast,
}: {
  clients: Client[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { currentUserUid, hasPermission } = useAuth();
  const canEdit = hasPermission('canManageClients') || hasPermission('canSell');

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const [form, setForm] = useState({
    name: '',
    document: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    automationPlatform: '',
    automationEmail: '',
    automationPassword: '',
    automationNotes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.document || '').toLowerCase().includes(q) ||
        (c.automationPlatform || '').toLowerCase().includes(q)
    );
  }, [clients, search]);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      name: '',
      document: '',
      phone: '',
      email: '',
      address: '',
      city: '',
      automationPlatform: '',
      automationEmail: '',
      automationPassword: '',
      automationNotes: '',
    });
  };

  const handleEdit = (c: Client) => {
    setEditingId(c.id);
    setForm({
      name: c.name,
      document: c.document || '',
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
      city: c.city || '',
      automationPlatform: c.automationPlatform || '',
      automationEmail: c.automationEmail || '',
      automationPassword: c.automationPassword || '',
      automationNotes: c.automationNotes || '',
    });
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canEdit) return;
    const id = editingId || generateDocId('cli');
    const payload = {
      name: form.name.trim(),
      document: form.document.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      address: form.address.trim(),
      city: form.city.trim(),
      automationPlatform: form.automationPlatform.trim(),
      automationEmail: form.automationEmail.trim(),
      automationPassword: form.automationPassword.trim(),
      automationNotes: form.automationNotes.trim(),
      updatedAt: erpServerTimestamp(),
    };

    try {
      if (editingId) {
        await erpUpdateDoc(erpDoc('clients', id), payload);
        onToast('success', 'Cliente e credenciais de automação atualizados.');
      } else {
        await erpSetDoc(erpDoc('clients', id), {
          ...payload,
          createdByUid: currentUserUid,
          createdAt: erpServerTimestamp(),
        });
        onToast('success', 'Cliente cadastrado com sucesso.');
      }
      setShowForm(false);
      resetForm();
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar cliente.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `clients/${id}`);
      }
    }
  };

  const copyText = (label: string, val?: string) => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    onToast('success', `${label} copiado.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente por nome, CPF/CNPJ ou plataforma de automação..."
            className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm"
          />
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs"
          >
            <Plus className="w-4 h-4" />
            Novo Cliente
          </button>
        )}
      </div>

      {showForm && canEdit && (
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-bold text-navy-900">
              {editingId ? 'Editar Cadastro do Cliente' : 'Cadastrar Cliente'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-semibold text-slate-500"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Nome / Razão Social *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">CPF / CNPJ</label>
              <input
                value={form.document}
                onChange={(e) => setForm({ ...form, document: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Telefone / WhatsApp</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">E-mail de Contato</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cidade</label>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block font-semibold text-slate-700 mb-1">Endereço Completo</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          {/* Bloco de Acesso ao Sistema de Automação do Cliente */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
              <KeyRound className="w-4 h-4 text-gold-500" />
              Acesso do Sistema de Automação (para configurações técnicas)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Plataforma / App</label>
                <input
                  value={form.automationPlatform}
                  onChange={(e) => setForm({ ...form, automationPlatform: e.target.value })}
                  placeholder="Ex: Tuya, Intelbras, Hikvision, Alexa..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">E-mail da Automação</label>
                <input
                  value={form.automationEmail}
                  onChange={(e) => setForm({ ...form, automationEmail: e.target.value })}
                  placeholder="automacao.cliente@email.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Senha da Automação</label>
                <input
                  value={form.automationPassword}
                  onChange={(e) => setForm({ ...form, automationPassword: e.target.value })}
                  placeholder="Senha configurada no app/central"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white font-mono"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Observações Técnicas (Wi-Fi, IP, Serial)</label>
                <input
                  value={form.automationNotes}
                  onChange={(e) => setForm({ ...form, automationNotes: e.target.value })}
                  placeholder="Ex: IP fixo 192.168.1.50, central no quadro superior"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold"
            >
              {editingId ? 'Salvar Cliente' : 'Cadastrar Cliente'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            Nenhum cliente cadastrado ainda.
          </div>
        ) : (
          filtered.map((c) => {
            const revealed = Boolean(revealedIds[c.id]);
            return (
              <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-navy-900 flex items-center gap-1.5">
                      <User className="w-4 h-4 text-slate-400" />
                      {c.name}
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {[c.document, c.phone, c.city].filter(Boolean).join(' · ') || 'Sem documentos/telefone'}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleEdit(c)}
                      className="text-xs font-semibold text-navy-900 hover:underline shrink-0"
                    >
                      Editar
                    </button>
                  )}
                </div>

                {c.address && <p className="text-xs text-slate-600">{c.address}</p>}

                {(c.automationPlatform || c.automationEmail || c.automationPassword) && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-navy-900">
                        Automação: {c.automationPlatform || 'Configurada'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealedIds({ ...revealedIds, [c.id]: !revealed })}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-navy-900"
                      >
                        {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        {revealed ? 'Ocultar senha' : 'Mostrar senha'}
                      </button>
                    </div>
                    {c.automationEmail && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-slate-700 truncate">E-mail: {c.automationEmail}</span>
                        <button
                          type="button"
                          onClick={() => copyText('E-mail de automação', c.automationEmail)}
                          className="text-slate-500 hover:text-navy-900 p-1"
                          title="Copiar e-mail"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {c.automationPassword && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-slate-700">
                          Senha: {revealed ? c.automationPassword : '••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText('Senha de automação', c.automationPassword)}
                          className="text-slate-500 hover:text-navy-900 p-1"
                          title="Copiar senha"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {c.automationNotes && (
                      <p className="text-[11px] text-slate-500 pt-1">{c.automationNotes}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
