import React, { useState } from 'react';
import { KeyRound, Shield, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getApiAuthHeaders,
  notifyOperatorStoreChange,
} from '../lib/erpDb';
import {
  PERMISSION_LABELS,
  PermissionsMap,
  ROLE_LABELS,
  StaffMember,
  UserRole,
  getDefaultPermissionsForRole,
} from '../types/erp';

function extractCpfPrefix(cpf: string): string {
  const digits = cpf.replace(/\D/g, '');
  return digits.slice(0, 6);
}

function suggestUsernameFromName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 24);
}

export function UsersPermissionsModule({
  staffList,
  onToast,
}: {
  staffList: StaffMember[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('canManageUsers');

  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [editNewPassword, setEditNewPassword] = useState('');

  const [newForm, setNewForm] = useState({
    name: '',
    username: '',
    cpf: '',
    phone: '',
    email: '',
    password: '',
    role: 'vendedor' as UserRole,
    specialty: '',
    commissionSalePct: 3,
    commissionServicePct: 0,
    permissions: getDefaultPermissionsForRole('vendedor'),
  });

  const handleRoleChangeNew = (role: UserRole) => {
    setNewForm({
      ...newForm,
      role,
      commissionSalePct: role === 'vendedor' ? 3 : 0,
      commissionServicePct: role === 'tecnico' ? 15 : 0,
      permissions: getDefaultPermissionsForRole(role),
    });
  };

  const handleApplyCpfPrefixNew = () => {
    const prefix = extractCpfPrefix(newForm.cpf);
    if (prefix.length < 4) {
      onToast('error', 'Informe ao menos os 6 primeiros dígitos do CPF para preencher a senha.');
      return;
    }
    setNewForm({ ...newForm, password: prefix });
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;

    const cleanUsername = newForm.username.trim() || suggestUsernameFromName(newForm.name);
    if (cleanUsername.length < 3) {
      onToast('error', 'Informe um usuário de login com pelo menos 3 caracteres.');
      return;
    }
    if (newForm.password.length < 4) {
      onToast('error', 'A senha inicial deve ter no mínimo 4 caracteres (ex: os 6 primeiros dígitos do CPF).');
      return;
    }

    setCreating(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/auth/staff', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          name: newForm.name.trim(),
          username: cleanUsername,
          password: newForm.password,
          role: newForm.role,
          specialty: newForm.specialty.trim(),
          cpf: newForm.cpf.trim(),
          phone: newForm.phone.trim(),
          email: newForm.email.trim(),
          commissionSalePct: Number(newForm.commissionSalePct) || 0,
          commissionServicePct: Number(newForm.commissionServicePct) || 0,
          permissions: newForm.permissions,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { error?: string; user?: StaffMember };
      if (!resp.ok) {
        onToast('error', json.error || 'Erro ao cadastrar colaborador.');
        return;
      }

      notifyOperatorStoreChange();
      onToast(
        'success',
        `Colaborador ${newForm.name} criado! Acesso com usuário "${json.user?.username || cleanUsername}".`
      );
      setShowCreate(false);
      setNewForm({
        name: '',
        username: '',
        cpf: '',
        phone: '',
        email: '',
        password: '',
        role: 'vendedor',
        specialty: '',
        commissionSalePct: 3,
        commissionServicePct: 0,
        permissions: getDefaultPermissionsForRole('vendedor'),
      });
    } catch {
      onToast('error', 'Erro de conexão ao cadastrar colaborador.');
    } finally {
      setCreating(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!editingStaff || !canManage) return;
    setSavingEdit(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(`/api/auth/staff/${encodeURIComponent(editingStaff.uid)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          name: editingStaff.name,
          email: editingStaff.email || '',
          role: editingStaff.role,
          specialty: editingStaff.specialty || '',
          active: editingStaff.active,
          commissionSalePct: Number(editingStaff.commissionSalePct) || 0,
          commissionServicePct: Number(editingStaff.commissionServicePct) || 0,
          permissions: editingStaff.permissions,
          ...(editNewPassword.trim() ? { newPassword: editNewPassword.trim() } : {}),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        onToast('error', json.error || 'Erro ao salvar privilégios.');
        return;
      }
      notifyOperatorStoreChange();
      onToast('success', `Privilégios de ${editingStaff.name} atualizados com sucesso.`);
      setEditingStaff(null);
      setEditNewPassword('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar colaborador.');
    } finally {
      setSavingEdit(false);
    }
  };

  const groupedPerms = PERMISSION_LABELS.reduce<Record<string, typeof PERMISSION_LABELS>>((acc, item) => {
    if (!acc[item.group]) acc[item.group] = [];
    acc[item.group].push(item);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-navy-900">Equipe, Cargos &amp; Privilégios de Acesso</h3>
          <p className="text-xs text-slate-500">
            Crie login de usuário e senha (com atalho para usar o início do CPF) e defina privilégios individuais por função.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreate(!showCreate)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs"
          >
            <UserPlus className="w-4 h-4" />
            Novo Colaborador
          </button>
        )}
      </div>

      {/* FORMULÁRIO DE NOVO USUÁRIO */}
      {showCreate && canManage && (
        <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h4 className="text-sm font-bold text-navy-900">
              Cadastrar Acesso de Colaborador
            </h4>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nome Completo *</label>
              <input
                required
                value={newForm.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setNewForm((prev) => ({
                    ...prev,
                    name,
                    username: prev.username ? prev.username : suggestUsernameFromName(name),
                  }));
                }}
                placeholder="Ex: João da Silva"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Usuário de Login *</label>
              <input
                required
                value={newForm.username}
                onChange={(e) =>
                  setNewForm({ ...newForm, username: e.target.value.replace(/[^a-zA-Z0-9._-]/g, '') })
                }
                placeholder="Ex: joao.silva"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">CPF (para senha inicial)</label>
              <div className="flex gap-1.5">
                <input
                  value={newForm.cpf}
                  onChange={(e) => {
                    const cpfVal = e.target.value;
                    const prefix = extractCpfPrefix(cpfVal);
                    setNewForm((prev) => ({
                      ...prev,
                      cpf: cpfVal,
                      password:
                        !prev.password || prev.password === extractCpfPrefix(prev.cpf)
                          ? prefix
                          : prev.password,
                    }));
                  }}
                  placeholder="000.000.000-00"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={handleApplyCpfPrefixNew}
                  title="Preencher senha com os 6 primeiros dígitos do CPF"
                  className="px-2.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-navy-900 font-semibold whitespace-nowrap"
                >
                  Início CPF
                </button>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Senha Inicial * <span className="font-normal text-slate-500">(sugerido: 6 dígitos do CPF)</span>
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={newForm.password}
                onChange={(e) => setNewForm({ ...newForm, password: e.target.value })}
                placeholder="Ex: 123456"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                E-mail (opcional — aceito no login)
              </label>
              <input
                type="email"
                value={newForm.email}
                onChange={(e) => setNewForm({ ...newForm, email: e.target.value })}
                placeholder="colaborador@loja.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Telefone / WhatsApp</label>
              <input
                value={newForm.phone}
                onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })}
                placeholder="(00) 00000-0000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cargo / Perfil Base</label>
              <select
                value={newForm.role}
                onChange={(e) => handleRoleChangeNew(e.target.value as UserRole)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Especialidade (ex: Eletricista, CFTV)</label>
              <input
                value={newForm.specialty}
                onChange={(e) => setNewForm({ ...newForm, specialty: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Comissão Venda %</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={newForm.commissionSalePct}
                  onChange={(e) => setNewForm({ ...newForm, commissionSalePct: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Comissão Serv. %</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={newForm.commissionServicePct}
                  onChange={(e) => setNewForm({ ...newForm, commissionServicePct: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <p className="font-bold text-navy-900">Privilégios Liberados para este Usuário</p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {Object.entries(groupedPerms).map(([group, list]) => (
                <div key={group} className="space-y-1.5">
                  <p className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">{group}</p>
                  {list.map((perm) => (
                    <label key={perm.key} className="flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(newForm.permissions[perm.key])}
                        onChange={(e) =>
                          setNewForm({
                            ...newForm,
                            permissions: {
                              ...newForm.permissions,
                              [perm.key]: e.target.checked,
                            },
                          })
                        }
                      />
                      <span>{perm.label}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-slate-600 font-semibold">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2.5 rounded-xl bg-navy-900 text-white font-bold disabled:opacity-50"
            >
              {creating ? 'Criando Usuário...' : 'Cadastrar Colaborador'}
            </button>
          </div>
        </form>
      )}

      {/* LISTA DE COLABORADORES */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <th className="py-3 px-4">Colaborador</th>
              <th className="py-3 px-4">Login / Usuário</th>
              <th className="py-3 px-4">Cargo / Especialidade</th>
              <th className="py-3 px-4 text-right">Comissão Venda</th>
              <th className="py-3 px-4 text-right">Comissão Serviço</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Privilégios</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {staffList.map((st) => (
              <tr key={st.uid}>
                <td className="py-3 px-4 font-semibold text-navy-900">{st.name}</td>
                <td className="py-3 px-4 font-mono text-slate-700">{st.username || st.email || '—'}</td>
                <td className="py-3 px-4">
                  {ROLE_LABELS[st.role]}
                  {st.specialty ? ` · ${st.specialty}` : ''}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">{st.commissionSalePct}%</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">{st.commissionServicePct}%</td>
                <td className="py-3 px-4">
                  <span className={st.active ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                    {st.active ? 'Ativo' : 'Bloqueado'}
                  </span>
                </td>
                <td className="py-3 px-4 text-right">
                  {canManage && st.uid !== 'master_admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStaff(JSON.parse(JSON.stringify(st)));
                        setEditNewPassword('');
                      }}
                      className="inline-flex items-center gap-1 text-navy-900 font-bold hover:underline"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Editar Acessos
                    </button>
                  )}
                  {st.uid === 'master_admin' && (
                    <span className="text-[11px] font-semibold text-navy-700">Master Total</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* MODAL DE EDIÇÃO GRANULAR DE PRIVILÉGIOS */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full p-6 space-y-5 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-bold text-navy-900">
                  Permissões de {editingStaff.name}
                </h4>
                <p className="text-slate-500">
                  Marque ou desmarque privilégios individuais ou redefina a senha de acesso do colaborador.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 font-bold">
                <input
                  type="checkbox"
                  checked={editingStaff.active}
                  onChange={(e) => setEditingStaff({ ...editingStaff, active: e.target.checked })}
                />
                Usuário Ativo
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Cargo Base</label>
                <select
                  value={editingStaff.role}
                  onChange={(e) => {
                    const role = e.target.value as UserRole;
                    setEditingStaff({
                      ...editingStaff,
                      role,
                      permissions: getDefaultPermissionsForRole(role),
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Comissão Venda (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={editingStaff.commissionSalePct}
                  onChange={(e) =>
                    setEditingStaff({ ...editingStaff, commissionSalePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Comissão Serviço (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={editingStaff.commissionServicePct}
                  onChange={(e) =>
                    setEditingStaff({ ...editingStaff, commissionServicePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
            </div>

            {editingStaff.uid !== 'master_admin' && (
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center gap-3">
                <KeyRound className="w-4 h-4 text-navy-900 shrink-0" />
                <div className="flex-1 min-w-[200px]">
                  <label className="block font-bold text-navy-900 mb-1">
                    Redefinir Senha (opcional — deixe em branco para manter a atual)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editNewPassword}
                      onChange={(e) => setEditNewPassword(e.target.value)}
                      placeholder="Nova senha (mín. 4 dígitos ou início do CPF)"
                      className="flex-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-mono"
                    />
                    {editingStaff.cpf && extractCpfPrefix(editingStaff.cpf).length >= 4 && (
                      <button
                        type="button"
                        onClick={() => setEditNewPassword(extractCpfPrefix(editingStaff.cpf || ''))}
                        className="px-3 py-1.5 rounded-lg bg-navy-900 text-white font-semibold"
                      >
                        Usar início do CPF
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
              {Object.entries(groupedPerms).map(([group, list]) => (
                <div key={group} className="space-y-1.5">
                  <p className="font-bold text-navy-900 uppercase text-[10px] tracking-wider">{group}</p>
                  {list.map((perm) => (
                    <label key={perm.key} className="flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(editingStaff.permissions?.[perm.key])}
                        onChange={(e) => {
                          const nextPerms: PermissionsMap = {
                            ...getDefaultPermissionsForRole(editingStaff.role),
                            ...editingStaff.permissions,
                            [perm.key]: e.target.checked,
                          };
                          setEditingStaff({ ...editingStaff, permissions: nextPerms });
                        }}
                      />
                      <span>{perm.label}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingStaff(null);
                  setEditNewPassword('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-300 font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={handleSavePermissions}
                className="px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-50"
              >
                {savingEdit ? 'Salvando...' : 'Salvar Privilégios'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
