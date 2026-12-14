import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  User as UserIcon,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FaseCertaLogo } from '../components/FaseCertaLogo';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../types/erp';

function getSafeDashboardRedirect(pathname: string, search: string, state: unknown): string {
  const from =
    state && typeof state === 'object' && 'from' in state
      ? (state as { from?: unknown }).from
      : undefined;
  if (typeof from === 'string' && from.startsWith('/dashboard') && !from.startsWith('//')) {
    return from;
  }
  if (pathname.startsWith('/dashboard') && !pathname.startsWith('//')) {
    return `${pathname}${search}`;
  }
  return '/dashboard';
}

export function AuthScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const targetPath = getSafeDashboardRedirect(location.pathname, location.search, location.state);

  const {
    isAuthenticated,
    staffProfile,
    masterAuthStatus,
    refreshMasterAuthStatus,
    setupMasterAdmin,
    loginWithOperatorOrEmail,
    logout,
  } = useAuth();

  const [authTab, setAuthTab] = useState<'login' | 'setup'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [masterEmail, setMasterEmail] = useState('');
  const [masterPass, setMasterPass] = useState('');
  const [masterPassConfirm, setMasterPassConfirm] = useState('');
  const [showMasterPass, setShowMasterPass] = useState(false);
  const [showLoginPass, setShowLoginPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const apiOffline = masterAuthStatus.loaded && !masterAuthStatus.apiAvailable;
  const showSetupTab =
    masterAuthStatus.loaded && masterAuthStatus.apiAvailable && !masterAuthStatus.masterConfigured;

  useEffect(() => {
    if (showSetupTab) {
      setAuthTab('setup');
    } else if (masterAuthStatus.loaded) {
      setAuthTab('login');
    }
  }, [showSetupTab, masterAuthStatus.loaded]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      await loginWithOperatorOrEmail(identifier, password);
      navigate(targetPath, { replace: true });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível entrar. Verifique seus dados e tente novamente.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleMasterSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (masterPass.length < 6) {
      setErrorMsg('A senha do Administrador Master deve ter pelo menos 6 caracteres.');
      return;
    }
    if (masterPass !== masterPassConfirm) {
      setErrorMsg('As senhas informadas não conferem.');
      return;
    }
    setSubmitting(true);
    try {
      await setupMasterAdmin(masterPass, masterEmail);
      navigate(targetPath, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao configurar senha inicial.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryConnection = async () => {
    setRetrying(true);
    setErrorMsg('');
    try {
      await refreshMasterAuthStatus();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy-900 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 bg-white rounded-2xl overflow-hidden border border-navy-800 shadow-xl">
        {/* Painel Esquerdo Institucional */}
        <div className="md:col-span-5 bg-[#0C0E13] text-white p-8 flex flex-col justify-between border-b md:border-b-0 md:border-r border-[#1E232E]">
          <div className="space-y-5">
            <div className="pt-1">
              <FaseCertaLogo variant="dark" size="lg" />
            </div>
            <h1 className="text-2xl font-bold leading-snug text-white">
              Gestão integrada de loja online, vendas, estoque, pagamentos e fiscal.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Acesse com o usuário <span className="font-mono font-bold text-[#F5B800]">Admin</span>, seu e-mail cadastrado ou login da equipe Fase Certa para operar balcão, vitrine, Mercado Pago, InfinitePay, agenda e ponto mobile.
            </p>
          </div>
          <div className="pt-6 border-t border-[#1E232E] text-xs text-slate-300 space-y-3">
            <div className="space-y-1">
              <p className="font-semibold text-gold-400 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                Banco único SQLite &amp; Manual IA
              </p>
              <p>Vendedores · Estoquistas · Caixa · Financeiro · Técnicos &amp; Eletricistas</p>
            </div>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-medium transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar à página inicial</span>
            </Link>
          </div>
        </div>

        {/* Formulário de Acesso */}
        <div className="md:col-span-7 p-8 flex flex-col justify-center space-y-5">
          <div>
            <h2 className="text-xl font-bold text-navy-900">
              {showSetupTab && authTab === 'setup'
                ? 'Criar senha do Admin (1º acesso)'
                : 'Entrar no Sistema'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {showSetupTab && authTab === 'setup'
                ? 'Defina a senha inicial do Administrador Master para ativar a conta e acessar o painel.'
                : (
                  <>
                    Informe seu usuário (ex: <span className="font-mono font-semibold text-navy-900">Admin</span> ou login da equipe) ou e-mail e senha.
                  </>
                )}
            </p>
          </div>

          {apiOffline && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-3">
              <p className="font-bold">Servidor SQLite não encontrado neste endereço</p>
              <p className="leading-relaxed">
                O VoltStore ERP utiliza banco SQLite no servidor Node. Se você abriu uma hospedagem apenas estática, inicie ou publique o aplicativo com o backend Node ativo.
              </p>
              <button
                type="button"
                disabled={retrying}
                onClick={handleRetryConnection}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 text-gold-300 font-bold hover:bg-navy-800 transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Verificando...' : 'Tentar novamente'}
              </button>
            </div>
          )}

          {!apiOffline && masterAuthStatus.ephemeralStorage && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
              <p className="font-bold">Modo temporário na Vercel (/tmp)</p>
              <p className="leading-relaxed text-amber-900">
                Nesta hospedagem serverless, os arquivos SQLite em <span className="font-mono">/tmp</span> podem ser apagados ao reiniciar o servidor. Exporte um backup <span className="font-mono">.db</span> regularmente em Configurações.
              </p>
            </div>
          )}

          {showSetupTab && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('setup');
                  setErrorMsg('');
                }}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
                  authTab === 'setup'
                    ? 'bg-navy-900 text-gold-300'
                    : 'text-slate-600 hover:text-navy-900'
                }`}
              >
                1º acesso Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  setErrorMsg('');
                }}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
                  authTab === 'login'
                    ? 'bg-navy-900 text-gold-300'
                    : 'text-slate-600 hover:text-navy-900'
                }`}
              >
                Entrar com equipe
              </button>
            </div>
          )}

          {isAuthenticated && staffProfile && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-navy-900 truncate">
                  Sessão ativa: {staffProfile.name}
                </p>
                <p className="text-[11px] text-slate-500">
                  {ROLE_LABELS[staffProfile.role]} · Você já pode acessar a aplicação.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => navigate(targetPath)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 text-xs font-bold transition-colors"
                >
                  <span>Abrir Painel</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Sair
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {showSetupTab && authTab === 'setup' ? (
            <form onSubmit={handleMasterSetup} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Usuário Master
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    readOnly
                    value="Admin"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-sm font-bold text-navy-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  E-mail do Admin (opcional, também aceito no login)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    maxLength={140}
                    autoComplete="email"
                    value={masterEmail}
                    onChange={(e) => setMasterEmail(e.target.value)}
                    placeholder="admin@sualoja.com"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nova senha do Admin
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showMasterPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={masterPass}
                    onChange={(e) => setMasterPass(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMasterPass((prev) => !prev)}
                    aria-label={showMasterPass ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy-900"
                  >
                    {showMasterPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirmar nova senha
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showMasterPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={masterPassConfirm}
                    onChange={(e) => setMasterPassConfirm(e.target.value)}
                    placeholder="Repita a senha escolhida"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-sm transition-colors disabled:opacity-60"
              >
                {submitting ? 'Ativando Admin...' : 'Criar senha do Admin e entrar'}
              </button>

              <p className="text-[11px] text-slate-500">
                Esta etapa aparece apenas uma vez. Após salvar, a senha fica protegida no banco SQLite e você poderá criar os usuários da equipe em Equipe &amp; Permissões.
              </p>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Usuário ou E-mail
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Admin, usuário ou e-mail"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Senha
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showLoginPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPass((prev) => !prev)}
                    aria-label={showLoginPass ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy-900"
                  >
                    {showLoginPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || apiOffline}
                className="w-full py-3 px-4 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-sm transition-colors disabled:opacity-60"
              >
                {submitting ? 'Autenticando...' : 'Entrar no Sistema'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
