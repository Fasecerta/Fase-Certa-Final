import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  FolderArchive,
  History,
  KeyRound,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Store,
  Upload,
} from 'lucide-react';
import { OFFICIAL_LOGO_TRANSPARENT_URL } from '../components/FaseCertaLogo';
import { useAuth } from '../context/AuthContext';
import { DEMO_STAFF } from '../lib/demoSeedData';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  getApiAuthHeaders,
  notifyOperatorStoreChange,
} from '../lib/erpDb';
import { compressImageFile, formatDateTime } from '../lib/format';
import { ROLE_LABELS } from '../types/erp';

const BACKUP_COLLECTIONS = [
  'store_settings',
  'staff_directory',
  'brands',
  'suppliers',
  'products',
  'clients',
  'quotes',
  'sales',
  'service_orders',
  'time_entries',
  'advances',
  'commissions',
  'cash_movements',
  'cash_sessions',
  'fiscal_invoices',
  'stock_audits',
  'xml_imports',
  'marketplace_connections',
  'marketplace_listings',
  'marketplace_orders',
  'marketplace_sync_logs',
  'payment_transactions',
] as const;

type BackupCategory = 'daily' | 'manual' | 'pre-update';

interface BackupPolicyConfig {
  dailyEnabled: boolean;
  retentionDays: number;
  hourLocal: number;
  lastDailyRunDate: string;
  lastDailyAt: string;
  lastDailyFolder: string;
  lastDailyStatus: string;
}

interface BackupSnapshotRecord {
  id: string;
  category: BackupCategory;
  folderName: string;
  createdAt: string;
  schemaVersion: number;
  dbBytes: number;
  jsonBytes: number;
  dbSha256: string;
  notes: string;
  hasDbFile: boolean;
  hasJsonFile: boolean;
  recordCount: number;
  userCount: number;
}

interface SchemaMigrationRecord {
  version: number;
  name: string;
  description: string;
  checksum: string;
  appliedAt: string;
  durationMs: number;
  status: string;
}

interface BackupOverviewResponse {
  databaseEngine: 'sqlite';
  ephemeralStorage?: boolean;
  dbSizeBytes: number;
  schemaVersion: number;
  latestSchemaVersion: number;
  isCustomDataDir: boolean;
  folders: {
    daily: string;
    manual: string;
    preUpdate: string;
  };
  countsByCategory: Record<BackupCategory, number>;
  policy: BackupPolicyConfig;
  backups: BackupSnapshotRecord[];
  migrations: {
    currentVersion: number;
    latestVersion: number;
    migrations: SchemaMigrationRecord[];
  };
}

interface ParsedBackupPreview {
  fileName: string;
  exportedAt: string;
  version: number;
  counts: Record<string, number>;
  totalDocs: number;
  raw: {
    format: 'voltstore-erp-backup';
    version: number;
    exportedAt: string;
    collections: Record<string, Record<string, Record<string, unknown>>>;
  };
}

interface PendingSqliteUploadPreview {
  fileName: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  userCount: number;
  recordCount: number;
  schemaVersion: number;
}

export interface SettingsCounts {
  products: number;
  clients: number;
  staff: number;
  sales: number;
  quotes: number;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const CATEGORY_LABELS: Record<BackupCategory, string> = {
  daily: 'Diário',
  manual: 'Manual',
  'pre-update': 'Pré-Atualização',
};

export function SettingsModule({
  counts,
  onToast,
}: {
  counts?: SettingsCounts;
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { isSuperAdmin, staffProfile, storeSettings, updateCurrentUser, hasPermission } = useAuth();
  const canEdit = hasPermission('canManageSettings');

  const [form, setForm] = useState({
    storeName: storeSettings.storeName,
    tradeName: storeSettings.tradeName || '',
    cnpj: storeSettings.cnpj || '',
    stateRegistration: storeSettings.stateRegistration || '',
    municipalRegistration: storeSettings.municipalRegistration || '',
    taxRegime: storeSettings.taxRegime || 'simples_nacional',
    phone: storeSettings.phone || '',
    email: storeSettings.email || '',
    address: storeSettings.address || '',
    city: storeSettings.city || '',
    state: storeSettings.state || '',
    zipCode: storeSettings.zipCode || '',
    pixKey: storeSettings.pixKey || '',
    pixType: storeSettings.pixType || 'CNPJ',
    logoDataUrl: storeSettings.logoDataUrl || '',
  });
  const [saving, setSaving] = useState(false);

  // Backup, Pastas Separadas, Política Diária & Migrações
  const [overview, setOverview] = useState<BackupOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [activeFolderTab, setActiveFolderTab] = useState<BackupCategory | 'all'>('daily');

  const [policyForm, setPolicyForm] = useState({
    dailyEnabled: true,
    retentionDays: 30,
    hourLocal: 2,
  });
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningBackupCat, setRunningBackupCat] = useState<BackupCategory | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const [pendingFolderRestore, setPendingFolderRestore] = useState<BackupSnapshotRecord | null>(
    null
  );
  const [restoringFolder, setRestoringFolder] = useState(false);

  const [pendingSqliteFile, setPendingSqliteFile] = useState<PendingSqliteUploadPreview | null>(
    null
  );
  const [restoringSqliteFile, setRestoringSqliteFile] = useState(false);

  const [exportingBackup, setExportingBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [pendingBackup, setPendingBackup] = useState<ParsedBackupPreview | null>(null);

  // Dados de Teste
  const [seedingDemo, setSeedingDemo] = useState(false);

  // Alteração de senha do Admin Master
  const [adminEmail, setAdminEmail] = useState(staffProfile?.email || '');
  const [currentMasterPass, setCurrentMasterPass] = useState('');
  const [newMasterPass, setNewMasterPass] = useState('');
  const [confirmMasterPass, setConfirmMasterPass] = useState('');
  const [showMasterPassFields, setShowMasterPassFields] = useState(false);
  const [savingMasterPass, setSavingMasterPass] = useState(false);

  const loadBackupOverview = useCallback(async () => {
    if (!canEdit) return;
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/overview', {
        headers,
        cache: 'no-store',
      });
      const json = (await resp.json().catch(() => ({}))) as BackupOverviewResponse & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Não foi possível carregar o histórico de backups.');
      }
      setOverview(json);
      if (json.policy) {
        setPolicyForm({
          dailyEnabled: Boolean(json.policy.dailyEnabled),
          retentionDays: Number(json.policy.retentionDays) || 30,
          hourLocal: Number(json.policy.hourLocal ?? 2),
        });
      }
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Falha ao consultar backups e versões do SQLite.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, [canEdit]);

  useEffect(() => {
    void loadBackupOverview();
  }, [loadBackupOverview]);

  useEffect(() => {
    setForm({
      storeName: storeSettings.storeName,
      tradeName: storeSettings.tradeName || '',
      cnpj: storeSettings.cnpj || '',
      stateRegistration: storeSettings.stateRegistration || '',
      municipalRegistration: storeSettings.municipalRegistration || '',
      taxRegime: storeSettings.taxRegime || 'simples_nacional',
      phone: storeSettings.phone || '',
      email: storeSettings.email || '',
      address: storeSettings.address || '',
      city: storeSettings.city || '',
      state: storeSettings.state || '',
      zipCode: storeSettings.zipCode || '',
      pixKey: storeSettings.pixKey || '',
      pixType: storeSettings.pixType || 'CNPJ',
      logoDataUrl: storeSettings.logoDataUrl || '',
    });
  }, [storeSettings]);

  const handleChangeMasterPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMasterPass) {
      onToast('error', 'Informe a senha atual do Admin.');
      return;
    }
    if (newMasterPass.length < 6 || newMasterPass.length > 128) {
      onToast('error', 'A nova senha do Admin deve ter entre 6 e 128 caracteres.');
      return;
    }
    if (newMasterPass !== confirmMasterPass) {
      onToast('error', 'A confirmação da nova senha não confere.');
      return;
    }
    setSavingMasterPass(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/auth/master-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          currentPassword: currentMasterPass,
          newPassword: newMasterPass,
          email: adminEmail.trim(),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        user?: typeof staffProfile;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Não foi possível alterar a senha do Admin.');
      }
      if (json.user) {
        updateCurrentUser(json.user);
      }
      notifyOperatorStoreChange();
      setCurrentMasterPass('');
      setNewMasterPass('');
      setConfirmMasterPass('');
      onToast('success', 'Credenciais do Administrador Master atualizadas com sucesso!');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao alterar senha do Admin.');
    } finally {
      setSavingMasterPass(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 360, 0.85);
      setForm({ ...form, logoDataUrl: compressed });
      onToast('success', 'Logo carregada! Clique em "Salvar Configurações" para aplicar.');
    } catch {
      onToast('error', 'Não foi possível processar a imagem da logo.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    try {
      await erpSetDoc(
        erpDoc('store_settings', 'main'),
        {
          storeName: form.storeName.trim(),
          tradeName: form.tradeName.trim(),
          cnpj: form.cnpj.trim(),
          stateRegistration: form.stateRegistration.trim(),
          municipalRegistration: form.municipalRegistration.trim(),
          taxRegime: form.taxRegime,
          phone: form.phone.trim(),
          email: form.email.trim(),
          address: form.address.trim(),
          city: form.city.trim(),
          state: form.state.trim(),
          zipCode: form.zipCode.trim(),
          pixKey: form.pixKey.trim(),
          pixType: form.pixType,
          logoDataUrl: form.logoDataUrl,
          expenseCategories: storeSettings.expenseCategories,
          ...(storeSettings.certA1 ? { certA1: storeSettings.certA1 } : {}),
          updatedAt: erpServerTimestamp(),
        },
        { merge: true }
      );
      onToast('success', 'Identidade da loja, logo e Chave Pix atualizadas!');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingPolicy(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(policyForm),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        overview?: Omit<BackupOverviewResponse, 'migrations'>;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Erro ao salvar política de backup diário.');
      }
      await loadBackupOverview();
      onToast('success', 'Política de backup automático diário atualizada!');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao salvar política.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRunServerBackup = async (category: BackupCategory) => {
    if (!canEdit) return;
    setRunningBackupCat(category);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ category }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        snapshot?: BackupSnapshotRecord;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Não foi possível gerar o backup.');
      }
      await loadBackupOverview();
      setActiveFolderTab(category);
      onToast(
        'success',
        `Backup (${CATEGORY_LABELS[category]}) salvo com cópia .db e .json na pasta ${json.snapshot?.folderName || ''}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Falha ao executar backup.');
    } finally {
      setRunningBackupCat(null);
    }
  };

  const handleDownloadLiveSqliteDb = async () => {
    if (!isSuperAdmin) return;
    setDownloadingKey('live-db');
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/download-live-db', { headers });
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Falha ao baixar banco SQLite.');
      }
      const blob = await resp.blob();
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
      triggerBlobDownload(blob, `voltstore-completo-${stamp}.db`);
      await loadBackupOverview();
      onToast('success', 'Cópia SQLite completa (.db) gerada e salva também em Pré-Atualização.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao baixar arquivo .db.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadFolderArtifact = async (
    snap: BackupSnapshotRecord,
    format: 'db' | 'json'
  ) => {
    const key = `${snap.id}:${format}`;
    setDownloadingKey(key);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch(
        `/api/erp/backups/download/${encodeURIComponent(snap.category)}/${encodeURIComponent(snap.folderName)}/${format}`,
        { headers }
      );
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Arquivo não disponível.');
      }
      const blob = await resp.blob();
      triggerBlobDownload(blob, `voltstore-${snap.category}-${snap.folderName}.${format}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao baixar arquivo.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleConfirmRestoreFolder = async () => {
    if (!pendingFolderRestore || !isSuperAdmin) return;
    setRestoringFolder(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/restore-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          category: pendingFolderRestore.category,
          folderName: pendingFolderRestore.folderName,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        userCount?: number;
        recordCount?: number;
        currentSchemaVersion?: number;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Falha ao restaurar snapshot SQLite.');
      }
      setPendingFolderRestore(null);
      notifyOperatorStoreChange();
      await loadBackupOverview();
      onToast(
        'success',
        `Banco restaurado (${json.recordCount ?? 0} registros e ${json.userCount ?? 0} usuários/senhas preservados · Schema v${json.currentSchemaVersion ?? 3}).`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao restaurar snapshot.');
    } finally {
      setRestoringFolder(false);
    }
  };

  const handleSelectSqliteFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isSuperAdmin) return;
    if (file.size > 50 * 1024 * 1024) {
      onToast('error', 'Arquivo .db muito grande (limite de 50 MB).');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/inspect-db', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          ...headers,
        },
        body: buffer,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        userCount?: number;
        recordCount?: number;
        schemaVersion?: number;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Arquivo SQLite (.db) inválido.');
      }
      setPendingSqliteFile({
        fileName: file.name,
        sizeBytes: file.size,
        buffer,
        userCount: Number(json.userCount) || 0,
        recordCount: Number(json.recordCount) || 0,
        schemaVersion: Number(json.schemaVersion) || 1,
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Não foi possível validar o arquivo .db.');
    }
  };

  const handleConfirmRestoreSqliteFile = async () => {
    if (!pendingSqliteFile || !isSuperAdmin) return;
    setRestoringSqliteFile(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backups/restore-db', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          ...headers,
        },
        body: pendingSqliteFile.buffer,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        userCount?: number;
        recordCount?: number;
        currentSchemaVersion?: number;
      };
      if (!resp.ok) {
        throw new Error(json.error || 'Falha ao restaurar arquivo .db.');
      }
      setPendingSqliteFile(null);
      notifyOperatorStoreChange();
      await loadBackupOverview();
      onToast(
        'success',
        `Banco SQLite (.db) restaurado com sucesso (${json.recordCount ?? 0} registros e ${json.userCount ?? 0} logins/senhas preservados · v${json.currentSchemaVersion ?? 3}).`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao restaurar arquivo .db.');
    } finally {
      setRestoringSqliteFile(false);
    }
  };

  const handleExportBackup = async () => {
    if (!canEdit) return;
    setExportingBackup(true);
    try {
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
      const defaultName = `voltstore-backup-${stamp}.json`;

      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backup/export', { headers });
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        onToast('error', errJson.error || 'Não foi possível gerar o backup.');
        return;
      }
      const blob = await resp.blob();
      triggerBlobDownload(blob, defaultName);
      onToast('success', `Pacote JSON exportado (${defaultName}).`);
    } catch {
      onToast('error', 'Erro ao exportar arquivo de backup.');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      onToast('error', 'Arquivo muito grande (limite de 15 MB).');
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<ParsedBackupPreview['raw']>;
      if (
        !parsed ||
        parsed.format !== 'voltstore-erp-backup' ||
        parsed.version !== 1 ||
        !parsed.collections ||
        typeof parsed.collections !== 'object'
      ) {
        onToast('error', 'Arquivo inválido. Selecione um arquivo .json exportado pelo VoltStore ERP.');
        return;
      }

      const colCounts: Record<string, number> = {};
      let totalDocs = 0;
      for (const colName of BACKUP_COLLECTIONS) {
        const rawCol = parsed.collections[colName];
        const count =
          rawCol && typeof rawCol === 'object' && !Array.isArray(rawCol)
            ? Object.keys(rawCol).length
            : 0;
        colCounts[colName] = count;
        totalDocs += count;
      }

      if (totalDocs === 0) {
        onToast('error', 'Este arquivo de backup está vazio.');
        return;
      }

      setPendingBackup({
        fileName: file.name,
        exportedAt: String(parsed.exportedAt || ''),
        version: parsed.version,
        counts: colCounts,
        totalDocs,
        raw: parsed as ParsedBackupPreview['raw'],
      });
    } catch {
      onToast('error', 'Não foi possível ler o JSON selecionado. Verifique se o arquivo não está corrompido.');
    }
  };

  const handleConfirmImportBackup = async () => {
    if (!pendingBackup || !canEdit) return;
    setImportingBackup(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/backup/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          mode: importMode,
          backup: pendingBackup.raw,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        totalDocs?: number;
      };
      if (!resp.ok) {
        onToast('error', json.error || 'Falha ao restaurar backup.');
        return;
      }
      notifyOperatorStoreChange();
      setPendingBackup(null);
      await loadBackupOverview();
      onToast(
        'success',
        `Backup JSON restaurado no SQLite (${json.totalDocs || pendingBackup.totalDocs} registros). Snapshot pré-restauração salvo em backups/pre-update.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao importar arquivo de backup.');
    } finally {
      setImportingBackup(false);
    }
  };

  const handleSeedDemoData = async () => {
    if (!canEdit) return;
    setSeedingDemo(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/seed-demo', {
        method: 'POST',
        headers,
      });
      const json = (await resp.json().catch(() => ({}))) as {
        error?: string;
        added?: { brands: number; suppliers: number; products: number; clients: number; staff: number };
      };
      if (!resp.ok) {
        onToast('error', json.error || 'Erro ao gerar dados de teste.');
        return;
      }
      notifyOperatorStoreChange();
      await loadBackupOverview();
      const a = json.added || { brands: 0, suppliers: 0, products: 0, clients: 0, staff: 0 };
      const totalAdded = a.brands + a.suppliers + a.products + a.clients + a.staff;
      if (totalAdded === 0) {
        onToast('success', 'Todos os produtos, clientes e colaboradores de teste já estão cadastrados.');
      } else {
        onToast(
          'success',
          `Dados de teste adicionados: ${a.products} produtos, ${a.clients} clientes, ${a.staff} colaboradores, ${a.brands} marcas e ${a.suppliers} fornecedores.`
        );
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao carregar dados de teste.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const filteredBackups =
    overview?.backups.filter((b) => activeFolderTab === 'all' || b.category === activeFolderTab) ||
    [];

  return (
    <div className="space-y-6 max-w-5xl">
      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Store className="w-5 h-5 text-navy-900" />
            <div>
              <h3 className="text-base font-bold text-navy-900">Identidade da Loja, Logo &amp; Chave Pix</h3>
              <p className="text-slate-500">
                Essas informações aparecem automaticamente no cabeçalho azul marinho dos orçamentos em PDF, cupons e comprovantes.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">Nome / Razão Social da Loja *</label>
            <input
              required
              disabled={!canEdit}
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">CNPJ</label>
            <input
              disabled={!canEdit}
              value={form.cnpj}
              onChange={(e) => setForm({ ...form, cnpj: e.target.value })}
              placeholder="00.000.000/0001-00"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Inscrição Estadual (IE — DANFE)</label>
            <input
              disabled={!canEdit}
              value={form.stateRegistration}
              onChange={(e) => setForm({ ...form, stateRegistration: e.target.value })}
              placeholder="Ex: 10.123.456-7 ou ISENTO"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Inscrição Municipal (IM — NFS-e)</label>
            <input
              disabled={!canEdit}
              value={form.municipalRegistration}
              onChange={(e) => setForm({ ...form, municipalRegistration: e.target.value })}
              placeholder="Opcional"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Regime Tributário</label>
            <select
              disabled={!canEdit}
              value={form.taxRegime}
              onChange={(e) =>
                setForm({
                  ...form,
                  taxRegime: e.target.value === 'regime_normal' ? 'regime_normal' : 'simples_nacional',
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="simples_nacional">Simples Nacional (CSOSN 102)</option>
              <option value="regime_normal">Regime Normal (Lucro Presumido/Real)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Telefone / WhatsApp</label>
            <input
              disabled={!canEdit}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">Endereço Completo (aparece no topo do orçamento)</label>
            <input
              disabled={!canEdit}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Rua Exemplo, 123 - Centro"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Cidade</label>
            <input
              disabled={!canEdit}
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">UF</label>
            <input
              disabled={!canEdit}
              value={form.state}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
              maxLength={2}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">CEP</label>
            <input
              disabled={!canEdit}
              value={form.zipCode}
              onChange={(e) => setForm({ ...form, zipCode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
          </div>
        </div>

        {/* Chave Pix */}
        <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block font-bold text-navy-900 mb-1 flex items-center gap-1.5">
              <QrCode className="w-4 h-4" />
              Tipo da Chave Pix
            </label>
            <select
              disabled={!canEdit}
              value={form.pixType}
              onChange={(e) => setForm({ ...form, pixType: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
            >
              <option value="CNPJ">CNPJ</option>
              <option value="CPF">CPF</option>
              <option value="Telefone">Telefone</option>
              <option value="E-mail">E-mail</option>
              <option value="Chave Aleatória">Chave Aleatória</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block font-bold text-navy-900 mb-1">Chave Pix da Loja (exibida nos orçamentos)</label>
            <input
              disabled={!canEdit}
              value={form.pixKey}
              onChange={(e) => setForm({ ...form, pixKey: e.target.value })}
              placeholder="Informe sua chave Pix para facilitar pagamentos"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono"
            />
          </div>
        </div>

        {/* Logo da Loja */}
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-16 px-3 rounded-lg bg-[#001432] border border-slate-200 flex items-center justify-center shrink-0">
              <img
                src={form.logoDataUrl || OFFICIAL_LOGO_TRANSPARENT_URL}
                alt="Logo Fase Certa Soluções Inteligentes"
                className="h-12 w-auto max-w-[160px] object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
            <div>
              <p className="font-bold text-navy-900">Logo da Empresa</p>
              <p className="text-slate-500">
                {form.logoDataUrl
                  ? 'Imagem personalizada ativa — aplicada na vitrine, cabeçalhos e PDFs.'
                  : 'Logo oficial Fase Certa ativa em toda a vitrine, painel ERP, cupons e PDFs.'}
              </p>
            </div>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {form.logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, logoDataUrl: '' })}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:text-navy-900 font-semibold text-xs whitespace-nowrap"
                >
                  Restaurar Oficial
                </button>
              )}
              <label className="px-4 py-2 rounded-xl bg-navy-900 text-white font-bold cursor-pointer whitespace-nowrap">
                Enviar Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
            </div>
          )}
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        )}
      </form>

      {/* SENHA DO ADMINISTRADOR MASTER */}
      {isSuperAdmin && (
        <form
          onSubmit={handleChangeMasterPassword}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-navy-900 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-navy-900">Senha do Administrador Master</h3>
                <p className="text-slate-500">
                  Altere o e-mail de acesso e a senha do usuário <span className="font-mono font-semibold text-navy-900">Admin</span> no banco SQLite.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowMasterPassFields((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-slate-600 hover:text-navy-900 font-semibold whitespace-nowrap"
            >
              {showMasterPassFields ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              {showMasterPassFields ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">E-mail do Admin</label>
              <input
                type="email"
                maxLength={140}
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@sualoja.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Senha atual *</label>
              <input
                type={showMasterPassFields ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentMasterPass}
                onChange={(e) => setCurrentMasterPass(e.target.value)}
                placeholder="Digite a senha atual"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nova senha *</label>
              <input
                type={showMasterPassFields ? 'text' : 'password'}
                required
                minLength={6}
                maxLength={128}
                autoComplete="new-password"
                value={newMasterPass}
                onChange={(e) => setNewMasterPass(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Confirmar nova senha *</label>
              <input
                type={showMasterPassFields ? 'text' : 'password'}
                required
                minLength={6}
                maxLength={128}
                autoComplete="new-password"
                value={confirmMasterPass}
                onChange={(e) => setConfirmMasterPass(e.target.value)}
                placeholder="Repita a nova senha"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingMasterPass}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold disabled:opacity-60 whitespace-nowrap"
            >
              <KeyRound className="w-4 h-4" />
              {savingMasterPass ? 'Atualizando...' : 'Atualizar Senha do Admin'}
            </button>
          </div>
        </form>
      )}

      {/* PROTEÇÃO EM ATUALIZAÇÕES, POLÍTICA DIÁRIA E PASTAS DE BACKUP */}
      {canEdit && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <Database className="w-5 h-5 text-navy-900 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-navy-900">
                  Backups em Pastas Separadas, Política Diária &amp; Proteção em Atualizações
                </h3>
                <p className="text-slate-500">
                  Cada snapshot salva simultaneamente o banco <strong>SQLite (.db)</strong> completo com usuários/senhas e o pacote <strong>.json</strong> em pastas separadas no servidor.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadBackupOverview()}
              disabled={overviewLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
              Atualizar Painel
            </button>
          </div>

          {/* Aviso de armazenamento temporário na Vercel (/tmp) */}
          {overview?.ephemeralStorage && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-amber-950">
              <AlertTriangle className="w-5 h-5 text-navy-900 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-sm text-navy-900">
                  Armazenamento temporário ativo na Vercel (<span className="font-mono">/tmp</span>)
                </p>
                <p className="text-amber-900 leading-relaxed">
                  Funções serverless da Vercel reiniciam o diretório <span className="font-mono">/tmp</span> entre atualizações ou períodos de inatividade. Clique em <strong>Baixar Banco Completo (.db)</strong> ao encerrar suas alterações para guardar uma cópia segura fora da Vercel, ou utilize um servidor Node com disco persistente.
                </p>
              </div>
            </div>
          )}

          {/* Resumo tabular de operação e schema */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-4 border-b border-slate-100 pb-4">
            <div>
              <p className="text-slate-500 text-[11px]">Schema SQLite</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                v{overview?.schemaVersion ?? 3} / v{overview?.latestSchemaVersion ?? 3}
              </p>
            </div>
            <div>
              <p className="text-slate-500 text-[11px]">Tamanho Ativo</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                {formatBytes(overview?.dbSizeBytes || 0)}
              </p>
            </div>
            <div>
              <p className="text-slate-500 text-[11px]">Backups Diários</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                {overview?.countsByCategory.daily ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500 text-[11px]">Manuais</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                {overview?.countsByCategory.manual ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500 text-[11px]">Pré-Atualização</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                {overview?.countsByCategory['pre-update'] ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500 text-[11px]">Registros ERP</p>
              <p className="text-base font-bold text-navy-900 font-mono tabular-nums">
                {counts ? counts.products + counts.clients + counts.sales + counts.quotes : '—'}
              </p>
            </div>
          </div>

          {/* Ações Rápidas para Atualizações Sem Perda de Dados */}
          <div className="space-y-2.5 border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-navy-900 text-sm flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-navy-900" />
                  Preparar Atualização Sem Perda de Dados
                </p>
                <p className="text-slate-600">
                  Armazenamento:{' '}
                  <span className="font-mono text-navy-900">
                    {overview?.ephemeralStorage
                      ? 'Temporário serverless (/tmp na Vercel)'
                      : overview?.isCustomDataDir
                        ? 'Diretório externo persistente (VOLTSTORE_DATA_DIR)'
                        : 'Pasta padrão do servidor (.data)'}
                  </span>{' '}
                  · Antes de atualizar o sistema, crie um snapshot ou baixe o arquivo <span className="font-mono">.db</span> completo.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={runningBackupCat !== null}
                onClick={() => void handleRunServerBackup('pre-update')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60 whitespace-nowrap"
              >
                <FolderArchive className="w-4 h-4" />
                {runningBackupCat === 'pre-update'
                  ? 'Gerando Snapshot...'
                  : 'Gerar Snapshot Pré-Atualização'}
              </button>

              <button
                type="button"
                disabled={runningBackupCat !== null}
                onClick={() => void handleRunServerBackup('manual')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold disabled:opacity-60 whitespace-nowrap"
              >
                <Database className="w-4 h-4 text-gold-400" />
                {runningBackupCat === 'manual' ? 'Salvando...' : 'Executar Backup Manual Agora'}
              </button>

              {isSuperAdmin && (
                <button
                  type="button"
                  disabled={downloadingKey === 'live-db'}
                  onClick={() => void handleDownloadLiveSqliteDb()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 font-bold disabled:opacity-60 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  {downloadingKey === 'live-db'
                    ? 'Preparando .db...'
                    : 'Baixar Banco Completo (.db)'}
                </button>
              )}

              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                {exportingBackup ? 'Exportando...' : 'Baixar Pacote (.json)'}
              </button>
            </div>
          </div>

          {/* Política de Backup Automático Diário */}
          <form onSubmit={handleSavePolicy} className="space-y-4 border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-navy-900 text-sm flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-navy-900" />
                  Política de Backup Automático Diário
                </p>
                <p className="text-slate-600">
                  Salva automaticamente na pasta <span className="font-mono">backups/daily/</span> e remove backups diários mais antigos após o limite definido.
                </p>
              </div>
              <div className="text-slate-500 text-[11px] font-mono tabular-nums">
                {overview?.policy.lastDailyAt
                  ? `Último diário: ${formatDateTime(overview.policy.lastDailyAt)}`
                  : 'Nenhum diário registrado ainda'}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyForm.dailyEnabled}
                  onChange={(e) =>
                    setPolicyForm((prev) => ({ ...prev, dailyEnabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-navy-900"
                />
                <span className="font-semibold text-navy-900">Backup diário ativo</span>
              </label>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Horário diário (servidor)
                </label>
                <select
                  value={policyForm.hourLocal}
                  onChange={(e) =>
                    setPolicyForm((prev) => ({ ...prev, hourLocal: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Retenção na pasta diária (dias)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={policyForm.retentionDays}
                  onChange={(e) =>
                    setPolicyForm((prev) => ({
                      ...prev,
                      retentionDays: Math.max(1, Math.min(365, Number(e.target.value) || 30)),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono tabular-nums"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="flex-1 px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-bold disabled:opacity-60 whitespace-nowrap"
                >
                  {savingPolicy ? 'Salvando...' : 'Salvar Política'}
                </button>
                <button
                  type="button"
                  disabled={runningBackupCat !== null}
                  onClick={() => void handleRunServerBackup('daily')}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 font-semibold disabled:opacity-60 whitespace-nowrap"
                >
                  {runningBackupCat === 'daily' ? 'Rodando...' : 'Rodar Hoje'}
                </button>
              </div>
            </div>
          </form>

          {/* Pastas Separadas de Backup */}
          <div className="space-y-4 border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-bold text-navy-900 text-sm">Pastas Separadas no Servidor</p>
                <p className="text-slate-500">
                  Diretório selecionado:{' '}
                  <span className="font-mono text-navy-900">
                    {activeFolderTab === 'all'
                      ? 'backups/{daily, manual, pre-update}'
                      : `backups/${activeFolderTab}/`}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'daily', label: `Diários (${overview?.countsByCategory.daily ?? 0})` },
                    { id: 'manual', label: `Manuais (${overview?.countsByCategory.manual ?? 0})` },
                    {
                      id: 'pre-update',
                      label: `Pré-Atualização (${overview?.countsByCategory['pre-update'] ?? 0})`,
                    },
                    { id: 'all', label: 'Todos' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveFolderTab(tab.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      activeFolderTab === tab.id
                        ? 'bg-white text-navy-900 shadow-sm'
                        : 'text-slate-600 hover:text-navy-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {overviewError && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-800 flex items-center justify-between gap-2">
                <span>{overviewError}</span>
                <button
                  type="button"
                  onClick={() => void loadBackupOverview()}
                  className="font-bold underline whitespace-nowrap"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {overviewLoading && !overview ? (
              <div className="space-y-2">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="h-10 rounded-lg bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredBackups.length === 0 ? (
              <div className="p-6 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center space-y-2">
                <p className="font-semibold text-navy-900">
                  Nenhum snapshot encontrado nesta pasta ainda.
                </p>
                <p className="text-slate-500">
                  Execute um backup manual, diário ou pré-atualização para criar a cópia íntegra em disco.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void handleRunServerBackup(
                      activeFolderTab === 'all' ? 'manual' : activeFolderTab
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-navy-900 text-white font-bold whitespace-nowrap"
                >
                  <Database className="w-3.5 h-3.5 text-gold-400" />
                  Criar Primeiro Snapshot Agora
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-semibold">Data e Pasta</th>
                      <th className="py-2.5 px-3 font-semibold">Categoria / Origem</th>
                      <th className="py-2.5 px-3 font-semibold">Schema</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Arquivos</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBackups.map((snap) => (
                      <tr key={snap.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-semibold text-navy-900 tabular-nums">
                            {formatDateTime(snap.createdAt)}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {snap.folderName}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-semibold text-slate-800">
                            {CATEGORY_LABELS[snap.category]}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {snap.notes || 'Snapshot SQLite'}
                            {snap.recordCount > 0 &&
                              ` · ${snap.recordCount} registros · ${snap.userCount} usuários`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top font-mono tabular-nums text-slate-700">
                          v{snap.schemaVersion}
                          {snap.dbSha256 && (
                            <div className="text-[10px] text-slate-400">
                              sha256:{snap.dbSha256.slice(0, 8)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-700">
                          <div>{snap.hasDbFile ? `.db ${formatBytes(snap.dbBytes)}` : '—'}</div>
                          <div className="text-[11px] text-slate-500">
                            {snap.hasJsonFile ? `.json ${formatBytes(snap.jsonBytes)}` : '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isSuperAdmin && snap.hasDbFile && (
                              <button
                                type="button"
                                disabled={downloadingKey === `${snap.id}:db`}
                                onClick={() => void handleDownloadFolderArtifact(snap, 'db')}
                                className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 font-semibold whitespace-nowrap"
                              >
                                {downloadingKey === `${snap.id}:db` ? '...' : 'Baixar .db'}
                              </button>
                            )}
                            {snap.hasJsonFile && (
                              <button
                                type="button"
                                disabled={downloadingKey === `${snap.id}:json`}
                                onClick={() => void handleDownloadFolderArtifact(snap, 'json')}
                                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
                              >
                                {downloadingKey === `${snap.id}:json` ? '...' : 'Baixar .json'}
                              </button>
                            )}
                            {isSuperAdmin && snap.hasDbFile && (
                              <button
                                type="button"
                                onClick={() => setPendingFolderRestore(snap)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-navy-900 hover:bg-navy-800 text-gold-300 font-semibold whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Restaurar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Confirmação inline de restauração a partir de pasta do servidor */}
            {pendingFolderRestore && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-navy-900 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-navy-900 text-sm">
                      Confirmar restauração completa do snapshot SQLite?
                    </p>
                    <p className="text-slate-700">
                      Ponto selecionado:{' '}
                      <span className="font-mono font-semibold">
                        backups/{pendingFolderRestore.category}/{pendingFolderRestore.folderName}
                      </span>{' '}
                      (Schema v{pendingFolderRestore.schemaVersion} ·{' '}
                      {formatDateTime(pendingFolderRestore.createdAt)}).
                    </p>
                    <p className="text-slate-700">
                      Todos os cadastros, registros financeiros, usuários, permissões e senhas salvos nesse snapshot serão restaurados integralmente. Antes de aplicar, o servidor salvará automaticamente uma cópia do estado atual em{' '}
                      <span className="font-mono">backups/pre-update/</span>.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingFolderRestore(null)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={restoringFolder}
                    onClick={() => void handleConfirmRestoreFolder()}
                    className="px-5 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60 whitespace-nowrap"
                  >
                    {restoringFolder ? 'Restaurando...' : 'Confirmar Restauração (.db)'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Importar Arquivo de Backup Externo (.db Completo ou .json) */}
          <div className="space-y-4">
            <p className="font-bold text-navy-900 text-sm">Restaurar de Arquivo Externo</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {isSuperAdmin && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <p className="font-bold text-navy-900 text-sm">
                      Importar Banco SQLite Completo (.db)
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      Restaura todos os dados do ERP <strong>incluindo usuários, permissões e senhas</strong>. Compatível com backups de versões anteriores (migração automática após restaurar).
                    </p>
                  </div>
                  <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold cursor-pointer">
                    <Upload className="w-4 h-4 text-gold-400" />
                    Selecionar Arquivo .db
                    <input
                      type="file"
                      accept=".db,.sqlite,.sqlite3,application/octet-stream"
                      onChange={handleSelectSqliteFile}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-4">
                <div className="space-y-1">
                  <p className="font-bold text-navy-900 text-sm">
                    Importar Pacote de Dados (.json)
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    Selecione um arquivo <span className="font-mono font-semibold">.json</span> exportado pelo VoltStore ERP para mesclar ou substituir apenas as coleções de registros.
                  </p>
                </div>
                <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-navy-900 font-bold cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Selecionar Arquivo .json
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleSelectBackupFile}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {pendingSqliteFile && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-navy-900 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-navy-900 text-sm">
                      Banco SQLite validado:{' '}
                      <span className="font-mono">{pendingSqliteFile.fileName}</span>
                    </p>
                    <p className="text-slate-700 font-mono tabular-nums">
                      {formatBytes(pendingSqliteFile.sizeBytes)} · {pendingSqliteFile.recordCount}{' '}
                      registros · {pendingSqliteFile.userCount} usuários com login/senha · Schema v
                      {pendingSqliteFile.schemaVersion}
                    </p>
                    <p className="text-slate-700">
                      Um snapshot pré-atualização do banco atual será salvo automaticamente antes da substituição.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingSqliteFile(null)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={restoringSqliteFile}
                    onClick={() => void handleConfirmRestoreSqliteFile()}
                    className="px-5 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60"
                  >
                    {restoringSqliteFile ? 'Restaurando .db...' : 'Confirmar Restauração Completa'}
                  </button>
                </div>
              </div>
            )}

            {pendingBackup && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-navy-900 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-navy-900 text-sm">
                      Arquivo pronto para restauração:{' '}
                      <span className="font-mono">{pendingBackup.fileName}</span>
                    </p>
                    <p className="text-slate-700">
                      Gerado em{' '}
                      {pendingBackup.exportedAt
                        ? formatDateTime(pendingBackup.exportedAt)
                        : 'data não informada'}{' '}
                      · <strong className="font-mono tabular-nums">{pendingBackup.totalDocs}</strong>{' '}
                      registros totais.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white border border-amber-200 rounded-lg p-3">
                  <span>Produtos: <strong className="font-mono">{pendingBackup.counts.products || 0}</strong></span>
                  <span>Marcas: <strong className="font-mono">{pendingBackup.counts.brands || 0}</strong></span>
                  <span>Fornecedores: <strong className="font-mono">{pendingBackup.counts.suppliers || 0}</strong></span>
                  <span>Clientes: <strong className="font-mono">{pendingBackup.counts.clients || 0}</strong></span>
                  <span>Colaboradores: <strong className="font-mono">{pendingBackup.counts.staff_directory || 0}</strong></span>
                  <span>Orçamentos: <strong className="font-mono">{pendingBackup.counts.quotes || 0}</strong></span>
                  <span>Vendas: <strong className="font-mono">{pendingBackup.counts.sales || 0}</strong></span>
                  <span>Agenda OS: <strong className="font-mono">{pendingBackup.counts.service_orders || 0}</strong></span>
                  <span>Financeiro: <strong className="font-mono">{pendingBackup.counts.cash_movements || 0}</strong></span>
                  <span>Notas Fiscais: <strong className="font-mono">{pendingBackup.counts.fiscal_invoices || 0}</strong></span>
                  <span>Vales: <strong className="font-mono">{pendingBackup.counts.advances || 0}</strong></span>
                  <span>Comissões: <strong className="font-mono">{pendingBackup.counts.commissions || 0}</strong></span>
                </div>

                <div className="space-y-2">
                  <p className="font-bold text-navy-900">Como deseja restaurar?</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="flex items-start gap-2 p-3 rounded-lg bg-white border border-slate-300 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'merge'}
                        onChange={() => setImportMode('merge')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="block text-navy-900">Mesclar dados (Recomendado)</strong>
                        <span className="text-slate-600">
                          Mantém os registros atuais e adiciona/atualiza os itens do backup.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 p-3 rounded-lg bg-white border border-slate-300 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="block text-navy-900">Substituir tudo</strong>
                        <span className="text-slate-600">
                          Volta o sistema ao estado do arquivo (salva snapshot pré-restauração em backups/pre-update).
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingBackup(null)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={importingBackup}
                    onClick={() => void handleConfirmImportBackup()}
                    className="px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60"
                  >
                    {importingBackup ? 'Restaurando...' : 'Confirmar Restauração (.json)'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* HISTÓRICO DE VERSÕES & MIGRAÇÕES DO BANCO */}
      {canEdit && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-navy-900 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-navy-900">
                  Versionamento &amp; Histórico de Migrações do Banco
                </h3>
                <p className="text-slate-500">
                  Registro auditável de cada versão aplicada ao SQLite. Sempre que uma nova versão surgir, um snapshot pré-atualização é criado antes de migrar.
                </p>
              </div>
            </div>
            <div className="text-xs font-mono tabular-nums text-navy-900 font-bold">
              Versão atual: v{overview?.migrations.currentVersion ?? 3}
            </div>
          </div>

          {!overview?.migrations.migrations.length ? (
            <p className="text-slate-500">Nenhuma migração registrada ainda.</p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Versão</th>
                    <th className="py-2.5 px-3 font-semibold">Migração &amp; Descrição</th>
                    <th className="py-2.5 px-3 font-semibold">Assinatura</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Duração</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Aplicada em</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.migrations.migrations.map((mig) => (
                    <tr key={mig.version} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-navy-900 tabular-nums align-top">
                        v{mig.version}
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-semibold text-navy-900 font-mono">{mig.name}</div>
                        <div className="text-slate-600">{mig.description}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums align-top">
                        {mig.checksum.slice(0, 12)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 align-top">
                        {mig.durationMs} ms
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          {mig.status === 'reconciled' ? 'Reconciliada' : 'Aplicada'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 align-top">
                        {formatDateTime(mig.appliedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* DADOS DE TESTE (DEMONSTRAÇÃO) */}
      {canEdit && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-gold-500 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-navy-900">Dados de Teste (Demonstração)</h3>
                <p className="text-slate-500">
                  Popule rapidamente 8 produtos (com endereçamento e 2 em estoque baixo), 5 marcas, 3 fornecedores, 5 clientes com automação e 5 colaboradores — sem duplicar o que já existe.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={seedingDemo}
              onClick={() => void handleSeedDemoData()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold disabled:opacity-60 whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4" />
              {seedingDemo ? 'Gerando...' : 'Gerar Dados de Teste'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <p className="text-slate-600 mb-2">
              Acessos dos colaboradores de teste (a senha inicial de cada um são os <strong>6 primeiros dígitos do CPF</strong>; altere quando quiser em <strong>Equipe &amp; Permissões</strong>):
            </p>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3">Colaborador</th>
                  <th className="py-2 px-3">Usuário</th>
                  <th className="py-2 px-3">Cargo</th>
                  <th className="py-2 px-3">CPF Fictício (início = senha)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {DEMO_STAFF.map((st) => (
                  <tr key={st.uid}>
                    <td className="py-2 px-3 font-semibold text-navy-900">{st.name}</td>
                    <td className="py-2 px-3 font-mono text-slate-800">{st.username}</td>
                    <td className="py-2 px-3">{ROLE_LABELS[st.role]}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{st.cpf}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
