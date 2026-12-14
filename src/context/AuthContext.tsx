import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { setOperatorSessionToken } from '../lib/erpDb';
import {
  AuthMode,
  PermissionKey,
  StaffMember,
  StoreSettings,
} from '../types/erp';

const DEFAULT_EXPENSE_CATEGORIES = [
  'Material de Limpeza',
  'Alimentação',
  'Abastecimento',
  'Vale Transporte',
];

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  id: 'main',
  storeName: 'Fase Certa Soluções Inteligentes',
  tradeName: 'Fase Certa',
  cnpj: '',
  phone: '(62) 99397-7777',
  email: '',
  address: 'Rua GO-040, Qd. 70, Lt. 49, Sala 2 — Setor Garavelo B',
  city: 'Aparecida de Goiânia',
  state: 'GO',
  zipCode: '',
  pixKey: '',
  pixType: 'CNPJ',
  logoDataUrl: '',
  expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
  paymentGatewayConfig: {
    pixFeePct: 0.99,
    debitFeePct: 1.37,
    creditCashFeePct: 3.15,
    creditInstallmentFeePct: 5.39,
    infinitePayHandleLabel: '',
    mpEnabled: true,
    infinitePayEnabled: true,
    defaultOnlineProvider: 'mercadopago',
  },
};

export interface MasterAuthStatus {
  loaded: boolean;
  apiAvailable: boolean;
  masterConfigured: boolean;
  ephemeralStorage: boolean;
}

interface AuthContextValue {
  authReady: boolean;
  authMode: AuthMode | null;
  operatorUser: StaffMember | null;
  staffProfile: StaffMember | null;
  currentUserUid: string | null;
  currentUserName: string;
  isAuthenticated: boolean;
  storeSettings: StoreSettings;
  setStoreSettingsFromOperator: (settings: StoreSettings) => void;
  updateCurrentUser: (user: StaffMember) => void;
  isSuperAdmin: boolean;
  masterAuthStatus: MasterAuthStatus;
  refreshMasterAuthStatus: () => Promise<void>;
  setupMasterAdmin: (password: string, email?: string) => Promise<void>;
  loginWithOperatorOrEmail: (identifier: string, password: string) => Promise<void>;
  hasPermission: (perm: PermissionKey) => boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [operatorUser, setOperatorUser] = useState<StaffMember | null>(null);
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [masterAuthStatus, setMasterAuthStatus] = useState<MasterAuthStatus>({
    loaded: false,
    apiAvailable: false,
    masterConfigured: false,
    ephemeralStorage: false,
  });

  const refreshMasterAuthStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/auth/status', { cache: 'no-store' });
      const contentType = resp.headers.get('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = (await resp.json()) as {
          masterConfigured?: unknown;
          ephemeralStorage?: unknown;
        };
        if (typeof data.masterConfigured === 'boolean') {
          setMasterAuthStatus({
            loaded: true,
            apiAvailable: true,
            masterConfigured: data.masterConfigured,
            ephemeralStorage: Boolean(data.ephemeralStorage),
          });
          return;
        }
      }
    } catch {
      // Backend Node/SQLite unreachable
    }
    setMasterAuthStatus({
      loaded: true,
      apiAvailable: false,
      masterConfigured: false,
      ephemeralStorage: false,
    });
  }, []);

  useEffect(() => {
    void refreshMasterAuthStatus();
  }, [refreshMasterAuthStatus]);

  const authReady = masterAuthStatus.loaded;
  const authMode: AuthMode | null = operatorUser ? 'sqlite' : null;
  const staffProfile = operatorUser;
  const currentUserUid = operatorUser?.uid || null;
  const currentUserName =
    operatorUser?.name || operatorUser?.username || operatorUser?.email || 'Operador';

  const isSuperAdmin = Boolean(operatorUser?.uid === 'master_admin' && operatorUser.active);
  const isAuthenticated = Boolean(operatorUser && operatorUser.active);

  const hasPermission = useCallback(
    (perm: PermissionKey): boolean => {
      if (isSuperAdmin) return true;
      if (!staffProfile || !staffProfile.active) return false;
      if (staffProfile.role === 'admin') return true;
      return Boolean(staffProfile.permissions?.[perm]);
    },
    [isSuperAdmin, staffProfile]
  );

  const setStoreSettingsFromOperator = useCallback((settings: StoreSettings) => {
    setStoreSettings({
      ...DEFAULT_STORE_SETTINGS,
      ...settings,
      id: 'main',
      expenseCategories:
        Array.isArray(settings.expenseCategories) && settings.expenseCategories.length
          ? settings.expenseCategories
          : DEFAULT_EXPENSE_CATEGORIES,
    });
  }, []);

  const updateCurrentUser = useCallback((user: StaffMember) => {
    setOperatorUser(user);
  }, []);

  const setupMasterAdmin = async (password: string, email?: string) => {
    const resp = await fetch('/api/auth/setup-master', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, email: email?.trim() || undefined }),
    });
    const contentType = resp.headers.get('content-type') || '';
    const json = contentType.includes('application/json')
      ? ((await resp.json().catch(() => ({}))) as {
          error?: string;
          token?: string;
          user?: StaffMember;
        })
      : {};
    if (!resp.ok || !json.token || !json.user) {
      if (resp.status === 404 || !contentType.includes('application/json')) {
        setMasterAuthStatus({
          loaded: true,
          apiAvailable: false,
          masterConfigured: false,
          ephemeralStorage: false,
        });
        throw new Error(
          'O servidor Node com SQLite não está ativo neste endereço. Abra o aplicativo em um ambiente com backend Node.'
        );
      }
      throw new Error(json.error || 'Falha ao definir a senha do Administrador Master.');
    }
    setOperatorSessionToken(json.token);
    setOperatorUser(json.user);
    setMasterAuthStatus((prev) => ({
      loaded: true,
      apiAvailable: true,
      masterConfigured: true,
      ephemeralStorage: prev.ephemeralStorage,
    }));
  };

  const loginWithOperatorOrEmail = async (identifier: string, password: string) => {
    const clean = identifier.trim();
    let resp: Response;
    try {
      resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: clean, username: clean, password }),
      });
    } catch {
      setMasterAuthStatus({
        loaded: true,
        apiAvailable: false,
        masterConfigured: false,
        ephemeralStorage: false,
      });
      throw new Error(
        'Não foi possível conectar ao servidor Node/SQLite. Verifique se o backend está em execução.'
      );
    }

    const contentType = resp.headers.get('content-type') || '';
    if (resp.status === 404 || !contentType.includes('application/json')) {
      setMasterAuthStatus({
        loaded: true,
        apiAvailable: false,
        masterConfigured: false,
        ephemeralStorage: false,
      });
      throw new Error(
        'O servidor Node com SQLite não foi encontrado neste endereço (404). Acesse o aplicativo pelo servidor full-stack.'
      );
    }

    const json = (await resp.json().catch(() => ({}))) as {
      code?: string;
      error?: string;
      token?: string;
      user?: StaffMember;
    };

    if (resp.ok && json.token && json.user) {
      setOperatorSessionToken(json.token);
      setOperatorUser(json.user);
      setMasterAuthStatus((prev) => ({
        loaded: true,
        apiAvailable: true,
        masterConfigured: true,
        ephemeralStorage: prev.ephemeralStorage,
      }));
      return;
    }

    if (json.code === 'MASTER_NOT_CONFIGURED') {
      setMasterAuthStatus((prev) => ({
        loaded: true,
        apiAvailable: true,
        masterConfigured: false,
        ephemeralStorage: prev.ephemeralStorage,
      }));
    }

    const err = new Error(json.error || 'Usuário, e-mail ou senha incorretos.') as Error & {
      code?: string;
    };
    if (json.code) err.code = json.code;
    throw err;
  };

  const logout = async () => {
    setOperatorSessionToken(null);
    setOperatorUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        authReady,
        authMode,
        operatorUser,
        staffProfile,
        currentUserUid,
        currentUserName,
        isAuthenticated,
        storeSettings,
        setStoreSettingsFromOperator,
        updateCurrentUser,
        isSuperAdmin,
        masterAuthStatus,
        refreshMasterAuthStatus,
        setupMasterAdmin,
        loginWithOperatorOrEmail,
        hasPermission,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
