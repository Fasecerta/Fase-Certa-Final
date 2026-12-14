import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs, {
  type Database as SqlJsDatabase,
  type SqlJsStatic,
  type SqlValue,
} from 'sql.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type ServerUserRole =
  | 'admin'
  | 'vendedor'
  | 'estoquista'
  | 'caixa'
  | 'tecnico'
  | 'financeiro';

export type ServerPermissionsMap = Record<string, boolean>;

export const MASTER_ADMIN_UID = 'master_admin';
export const DEFAULT_ADMIN_EMAIL = 'wp.pm0705@gmail.com';

export const ALLOWED_COLLECTIONS = [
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
  'stock_audit_items',
  'xml_imports',
  'marketplace_connections',
  'marketplace_listings',
  'marketplace_orders',
  'marketplace_sync_logs',
  'payment_transactions',
] as const;

export type ErpCollectionName = (typeof ALLOWED_COLLECTIONS)[number];
const ALLOWED_COLLECTION_SET = new Set<string>(ALLOWED_COLLECTIONS);

export const BACKUP_CATEGORIES = ['daily', 'manual', 'pre-update'] as const;
export type BackupCategory = (typeof BACKUP_CATEGORIES)[number];
const BACKUP_CATEGORY_SET = new Set<string>(BACKUP_CATEGORIES);

const SAFE_BACKUP_FOLDER_REGEX =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}(?:_[a-z0-9-]+)?$/;

export type CollectionMap = Record<string, Record<string, unknown>>;
export type ErpStoreData = Record<ErpCollectionName, CollectionMap>;

export interface StoredUserRecord {
  uid: string;
  username: string;
  email: string;
  name: string;
  role: ServerUserRole;
  specialty: string;
  cpf: string;
  phone: string;
  active: boolean;
  commissionSalePct: number;
  commissionServicePct: number;
  permissions: ServerPermissionsMap;
  passwordHash: string;
  isMaster: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SanitizedUserRecord {
  uid: string;
  username: string;
  email: string;
  name: string;
  role: ServerUserRole;
  specialty: string;
  cpf: string;
  phone: string;
  active: boolean;
  commissionSalePct: number;
  commissionServicePct: number;
  permissions: ServerPermissionsMap;
  createdAt: string;
  updatedAt: string;
}

export interface SchemaMigrationRecord {
  version: number;
  name: string;
  description: string;
  checksum: string;
  appliedAt: string;
  durationMs: number;
  status: string;
}

export interface BackupPolicyConfig {
  dailyEnabled: boolean;
  retentionDays: number;
  hourLocal: number;
  lastDailyRunDate: string;
  lastDailyAt: string;
  lastDailyFolder: string;
  lastDailyStatus: string;
}

export interface BackupSnapshotRecord {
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

interface RawUserRow {
  uid: string;
  username: string;
  email: string;
  name: string;
  role: string;
  specialty: string;
  cpf: string;
  phone: string;
  active: number;
  commission_sale_pct: number;
  commission_service_pct: number;
  permissions_json: string;
  password_hash: string;
  is_master: number;
  created_at: string;
  updated_at: string;
}

interface RawErpRow {
  collection: string;
  id: string;
  data_json: string;
  updated_at?: string;
}

interface RawMetaRow {
  key?: string;
  value: string;
  updated_at?: string;
}

interface RawMigrationRow {
  version: number;
  name: string;
  description: string;
  checksum: string;
  applied_at: string;
  duration_ms: number;
  status: string;
}

interface RawBackupHistoryRow {
  id: string;
  category: string;
  folder_name: string;
  created_at: string;
  schema_version: number;
  db_bytes: number;
  json_bytes: number;
  db_sha256: string;
  notes: string;
  record_count?: number;
  user_count?: number;
}

const VALID_ROLES: ServerUserRole[] = [
  'admin',
  'vendedor',
  'estoquista',
  'caixa',
  'tecnico',
  'financeiro',
];

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'passwordHash',
  'password_hash',
]);

const DEFAULT_BACKUP_POLICY: BackupPolicyConfig = {
  dailyEnabled: true,
  retentionDays: 30,
  hourLocal: 2,
  lastDailyRunDate: '',
  lastDailyAt: '',
  lastDailyFolder: '',
  lastDailyStatus: 'pending',
};

let sqlJsStaticPromise: Promise<SqlJsStatic> | null = null;

function resolveSqlWasmBinary(): Uint8Array {
  const candidates: string[] = [];
  try {
    const req = createRequire(import.meta.url);
    candidates.push(req.resolve('sql.js/dist/sql-wasm.wasm'));
  } catch {
    // Fallback to explicit filesystem resolution (e.g. Vercel serverless bundle)
  }
  candidates.push(
    path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm')
  );

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return new Uint8Array(fs.readFileSync(candidate));
      }
    } catch {
      // Continue trying fallback paths
    }
  }

  throw new Error(
    'Arquivo sql-wasm.wasm não encontrado. Verifique a instalação de sql.js e a inclusão em vercel.json.'
  );
}

async function getSqlJsStatic(): Promise<SqlJsStatic> {
  if (!sqlJsStaticPromise) {
    sqlJsStaticPromise = (async () => {
      const wasmBinary = resolveSqlWasmBinary();
      return initSqlJs({
        wasmBinary: wasmBinary.buffer.slice(
          wasmBinary.byteOffset,
          wasmBinary.byteOffset + wasmBinary.byteLength
        ) as ArrayBuffer,
      });
    })().catch((err) => {
      sqlJsStaticPromise = null;
      throw err;
    });
  }
  return sqlJsStaticPromise;
}

function normalizeSqliteBytesForSqlJs(rawBytes: Uint8Array | Buffer): Uint8Array {
  const normalized = Uint8Array.from(rawBytes);
  // SQLite header offsets 18 & 19 store write/read format versions (2 = WAL, 1 = rollback journal).
  // Normalizing 2 -> 1 ensures WASM SQLite opens databases previously created with WAL mode.
  if (normalized.length >= 100 && (normalized[18] === 2 || normalized[19] === 2)) {
    normalized[18] = 1;
    normalized[19] = 1;
  }
  return normalized;
}

function queryAllOnDb<T>(db: SqlJsDatabase, sql: string, params: SqlValue[] = []): T[] {
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) {
      stmt.bind(params);
    }
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function queryOneOnDb<T>(db: SqlJsDatabase, sql: string, params: SqlValue[] = []): T | undefined {
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) {
      stmt.bind(params);
    }
    if (stmt.step()) {
      return stmt.getAsObject() as unknown as T;
    }
    return undefined;
  } finally {
    stmt.free();
  }
}

function runStmtOnDb(db: SqlJsDatabase, sql: string, params: SqlValue[] = []): void {
  const stmt = db.prepare(sql);
  try {
    stmt.run(params);
  } finally {
    stmt.free();
  }
}

function sanitizeJsonObject(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonObject(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = sanitizeJsonObject(v, depth + 1);
    }
    return out;
  }
  return null;
}

export function sanitizeUser(u: StoredUserRecord): SanitizedUserRecord {
  return {
    uid: u.uid,
    username: u.username,
    email: u.email,
    name: u.name,
    role: u.role,
    specialty: u.specialty,
    cpf: u.cpf,
    phone: u.phone,
    active: u.active,
    commissionSalePct: u.commissionSalePct,
    commissionServicePct: u.commissionServicePct,
    permissions: u.permissions,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export function isAllowedCollection(name: string): name is ErpCollectionName {
  return ALLOWED_COLLECTION_SET.has(name);
}

export function isBackupCategory(value: string): value is BackupCategory {
  return BACKUP_CATEGORY_SET.has(value);
}

export function isSafeBackupFolderName(folderName: string): boolean {
  return (
    typeof folderName === 'string' &&
    folderName.length >= 19 &&
    folderName.length <= 64 &&
    SAFE_BACKUP_FOLDER_REGEX.test(folderName)
  );
}

function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatFolderTimestamp(date = new Date(), suffix?: string): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex');
  const safeSuffix = suffix
    ? suffix
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 20)
    : '';
  return safeSuffix
    ? `${y}-${m}-${d}_${hh}-${mm}-${ss}_${safeSuffix}-${rand}`
    : `${y}-${m}-${d}_${hh}-${mm}-${ss}_${rand}`;
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Caminho fora do diretório permitido.');
  }
  return resolvedTarget;
}

function writeBufferAtomically(targetPath: string, data: Uint8Array | string, encoding?: BufferEncoding): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  if (typeof data === 'string') {
    fs.writeFileSync(tmpPath, data, { encoding: encoding || 'utf-8', mode: 0o600 });
  } else {
    fs.writeFileSync(tmpPath, Buffer.from(data), { mode: 0o600 });
  }
  fs.renameSync(tmpPath, targetPath);
  try {
    fs.chmodSync(targetPath, 0o600);
  } catch {
    // Ignore chmod error on filesystems without POSIX permissions
  }
}

function mapUserRow(
  row: RawUserRow,
  getDefaultPermissions: (role: ServerUserRole) => ServerPermissionsMap
): StoredUserRecord {
  const role: ServerUserRole = VALID_ROLES.includes(row.role as ServerUserRole)
    ? (row.role as ServerUserRole)
    : 'vendedor';
  let parsedPerms: ServerPermissionsMap = {};
  try {
    const raw = JSON.parse(row.permissions_json);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      parsedPerms = raw as ServerPermissionsMap;
    }
  } catch {
    parsedPerms = {};
  }
  return {
    uid: row.uid,
    username: row.username,
    email: row.email || '',
    name: row.name,
    role,
    specialty: row.specialty || '',
    cpf: row.cpf || '',
    phone: row.phone || '',
    active: Number(row.active) === 1,
    commissionSalePct: Number(row.commission_sale_pct) || 0,
    commissionServicePct: Number(row.commission_service_pct) || 0,
    permissions: { ...getDefaultPermissions(role), ...parsedPerms },
    passwordHash: row.password_hash || '',
    isMaster: Number(row.is_master) === 1 || row.uid === MASTER_ADMIN_UID,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface MigrationDefinition {
  version: number;
  name: string;
  description: string;
  sql: string;
  apply: (store: SqliteErpStore) => void;
}

const SCHEMA_MIGRATIONS: MigrationDefinition[] = [
  {
    version: 1,
    name: 'baseline_erp_schema',
    description:
      'Estrutura base do SQLite para usuários, permissões, metadados e coleções operacionais do ERP.',
    sql: `
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        uid TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        specialty TEXT NOT NULL DEFAULT '',
        cpf TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        commission_sale_pct REAL NOT NULL DEFAULT 0,
        commission_service_pct REAL NOT NULL DEFAULT 0,
        permissions_json TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_master INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
        ON users (LOWER(username));

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
        ON users (LOWER(email))
        WHERE email != '';

      CREATE TABLE IF NOT EXISTS erp_records (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (collection, id)
      );

      CREATE INDEX IF NOT EXISTS idx_erp_records_collection_updated
        ON erp_records (collection, updated_at);
    `,
    apply: (store) => {
      store.execRaw(SCHEMA_MIGRATIONS[0].sql);
    },
  },
  {
    version: 2,
    name: 'versioning_and_backup_policy',
    description:
      'Cria histórico de backups em pastas separadas (daily, manual, pre-update) e ativa a política automática diária de 30 dias.',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'applied'
      );

      CREATE TABLE IF NOT EXISTS backup_history (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('daily', 'manual', 'pre-update')),
        folder_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        db_bytes INTEGER NOT NULL DEFAULT 0,
        json_bytes INTEGER NOT NULL DEFAULT 0,
        db_sha256 TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        record_count INTEGER NOT NULL DEFAULT 0,
        user_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_backup_history_cat_created
        ON backup_history (category, created_at DESC);
    `,
    apply: (store) => {
      store.execRaw(SCHEMA_MIGRATIONS[1].sql);
      if (!store.getMeta('backup_policy_v1')) {
        store.setMeta('backup_policy_v1', JSON.stringify(DEFAULT_BACKUP_POLICY));
      }
    },
  },
  {
    version: 3,
    name: 'update_safe_audit_indexes',
    description:
      'Adiciona índices de auditoria de usuários/backups e garante compatibilidade de colunas para restauração entre versões.',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_users_role_active
        ON users (role, active);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_backup_history_cat_folder
        ON backup_history (category, folder_name);
    `,
    apply: (store) => {
      store.execRaw(SCHEMA_MIGRATIONS[2].sql);
      store.ensureBackupHistoryColumns();
      store.setMeta('update_safe_mode', 'enabled');
    },
  },
  {
    version: 4,
    name: 'marketplace_oauth_tokens',
    description:
      'Cria tabela segura server-side para tokens OAuth de Mercado Livre, Shopify, Shopee e TikTok Shop.',
    sql: `
      CREATE TABLE IF NOT EXISTS marketplace_tokens (
        channel TEXT PRIMARY KEY,
        access_token TEXT NOT NULL DEFAULT '',
        refresh_token TEXT NOT NULL DEFAULT '',
        shop_id TEXT NOT NULL DEFAULT '',
        shop_domain TEXT NOT NULL DEFAULT '',
        seller_id TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL DEFAULT '',
        extra_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `,
    apply: (store) => {
      store.execRaw(SCHEMA_MIGRATIONS[3].sql);
    },
  },
];

export const LATEST_SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1].version;

export interface SqliteErpStoreOptions {
  dataDir: string;
  isCustomDataDir?: boolean;
  dbFilename?: string;
  getDefaultPermissions: (role: ServerUserRole) => ServerPermissionsMap;
  createDefaultStoreSettings: () => Record<string, unknown>;
}

export class SqliteErpStore {
  public readonly dataDir: string;
  public readonly dbPath: string;
  public readonly backupsRootDir: string;
  public readonly isCustomDataDir: boolean;
  private readonly SQL: SqlJsStatic;
  private readonly db: SqlJsDatabase;
  private readonly getDefaultPermissions: (role: ServerUserRole) => ServerPermissionsMap;
  private readonly createDefaultStoreSettings: () => Record<string, unknown>;
  private inTransaction = false;
  private dirty = false;
  private dataRevision = 1;

  private constructor(
    SQL: SqlJsStatic,
    db: SqlJsDatabase,
    dataDir: string,
    dbPath: string,
    backupsRootDir: string,
    options: SqliteErpStoreOptions
  ) {
    this.SQL = SQL;
    this.db = db;
    this.dataDir = dataDir;
    this.dbPath = dbPath;
    this.backupsRootDir = backupsRootDir;
    this.isCustomDataDir = Boolean(options.isCustomDataDir);
    this.getDefaultPermissions = options.getDefaultPermissions;
    this.createDefaultStoreSettings = options.createDefaultStoreSettings;

    this.ensureBackupDirectories();
    const hadExistingDbFile = fs.existsSync(this.dbPath);

    this.initCorePragmasAndBootstrapTables();
    this.cleanupLegacyArtifacts();
    this.runMigrations(true);
    this.ensureDefaultStoreSettings();
    this.ensureMasterInDirectory();
    this.syncBackupHistoryFromDisk();

    if (!hadExistingDbFile || this.dirty) {
      this.persistDatabase(true);
    }
    this.cleanupSidecarJournalFiles();
  }

  public static async create(options: SqliteErpStoreOptions): Promise<SqliteErpStore> {
    const SQL = await getSqlJsStatic();
    const dataDir = path.resolve(options.dataDir);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    }
    const backupsRootDir = resolveConfinedPath(dataDir, 'backups');
    const safeFile = path.basename(options.dbFilename || 'voltstore.db');
    const dbPath = resolveConfinedPath(dataDir, safeFile);

    let db: SqlJsDatabase;
    if (fs.existsSync(dbPath)) {
      const diskBytes = fs.readFileSync(dbPath);
      if (diskBytes.length >= 100) {
        db = new SQL.Database(normalizeSqliteBytesForSqlJs(diskBytes));
      } else {
        db = new SQL.Database();
      }
    } else {
      db = new SQL.Database();
    }

    return new SqliteErpStore(SQL, db, dataDir, dbPath, backupsRootDir, options);
  }

  private persistDatabase(force = false): void {
    if (this.inTransaction && !force) {
      this.dirty = true;
      return;
    }
    const exported = this.db.export();
    writeBufferAtomically(this.dbPath, exported);
    this.dirty = false;
  }

  private cleanupSidecarJournalFiles(): void {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try {
        const sidecar = `${this.dbPath}${suffix}`;
        if (sidecar.startsWith(this.dataDir + path.sep) && fs.existsSync(sidecar)) {
          fs.unlinkSync(sidecar);
        }
      } catch {
        // Ignore stale sidecar cleanup errors
      }
    }
  }

  private ensureBackupDirectories(): void {
    if (!fs.existsSync(this.backupsRootDir)) {
      fs.mkdirSync(this.backupsRootDir, { recursive: true, mode: 0o700 });
    }
    for (const cat of BACKUP_CATEGORIES) {
      const catDir = resolveConfinedPath(this.backupsRootDir, cat);
      if (!fs.existsSync(catDir)) {
        fs.mkdirSync(catDir, { recursive: true, mode: 0o700 });
      }
    }
  }

  private cleanupLegacyArtifacts(): void {
    const legacyFiles = ['auth-users.json', 'erp-store.json', 'voltstore.pre-restore.json'];
    for (const fileName of legacyFiles) {
      try {
        const legacyPath = resolveConfinedPath(this.dataDir, fileName);
        if (fs.existsSync(legacyPath)) {
          fs.unlinkSync(legacyPath);
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  private initCorePragmasAndBootstrapTables(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'applied'
      );

      CREATE TABLE IF NOT EXISTS backup_history (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('daily', 'manual', 'pre-update')),
        folder_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        db_bytes INTEGER NOT NULL DEFAULT 0,
        json_bytes INTEGER NOT NULL DEFAULT 0,
        db_sha256 TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        record_count INTEGER NOT NULL DEFAULT 0,
        user_count INTEGER NOT NULL DEFAULT 0
      );
    `);
    this.ensureBackupHistoryColumns();
  }

  public execRaw(sql: string): void {
    this.db.exec(sql);
    this.dirty = true;
    this.persistDatabase();
  }

  public ensureBackupHistoryColumns(): void {
    const cols = queryAllOnDb<{ name?: string }>(this.db, 'PRAGMA table_info(backup_history)');
    const names = new Set(cols.map((c) => c.name || ''));
    let altered = false;
    if (!names.has('record_count')) {
      this.db.exec('ALTER TABLE backup_history ADD COLUMN record_count INTEGER NOT NULL DEFAULT 0');
      altered = true;
    }
    if (!names.has('user_count')) {
      this.db.exec('ALTER TABLE backup_history ADD COLUMN user_count INTEGER NOT NULL DEFAULT 0');
      altered = true;
    }
    if (altered) {
      this.dirty = true;
      this.persistDatabase();
    }
  }

  private tableExists(tableName: string): boolean {
    const row = queryOneOnDb<{ 1?: number }>(
      this.db,
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      [tableName]
    );
    return Boolean(row);
  }

  private hasExistingUserData(): boolean {
    if (!this.tableExists('users') && !this.tableExists('erp_records')) return false;
    let total = 0;
    if (this.tableExists('users')) {
      const r = queryOneOnDb<{ cnt: number }>(this.db, 'SELECT COUNT(*) AS cnt FROM users');
      total += Number(r?.cnt || 0);
    }
    if (this.tableExists('erp_records')) {
      const r = queryOneOnDb<{ cnt: number }>(this.db, 'SELECT COUNT(*) AS cnt FROM erp_records');
      total += Number(r?.cnt || 0);
    }
    return total > 0;
  }

  public getCurrentSchemaVersion(): number {
    if (!this.tableExists('schema_migrations')) return 0;
    const row = queryOneOnDb<{ ver: number }>(
      this.db,
      'SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations'
    );
    return Number(row?.ver || 0);
  }

  public runMigrations(createPreMigrationSnapshot = true): {
    appliedVersions: number[];
    currentVersion: number;
    preUpdateBackupFolder?: string;
  } {
    const appliedRows = queryAllOnDb<{ version: number }>(
      this.db,
      'SELECT version FROM schema_migrations'
    );
    const appliedSet = new Set(appliedRows.map((r) => Number(r.version)));
    const pending = SCHEMA_MIGRATIONS.filter((m) => !appliedSet.has(m.version));

    if (pending.length === 0) {
      if (this.getMeta('schema_version') !== String(LATEST_SCHEMA_VERSION)) {
        this.setMeta('schema_version', String(LATEST_SCHEMA_VERSION));
      }
      return { appliedVersions: [], currentVersion: this.getCurrentSchemaVersion() };
    }

    const hadLegacyVersion1Schema =
      !appliedSet.has(1) && this.tableExists('users') && this.tableExists('erp_records');

    let preUpdateBackupFolder: string | undefined;
    if (createPreMigrationSnapshot && this.hasExistingUserData()) {
      try {
        const snap = this.createBackupSnapshot(
          'pre-update',
          `Snapshot automático antes da migração para v${LATEST_SCHEMA_VERSION}`
        );
        preUpdateBackupFolder = snap.folderName;
      } catch {
        // Proceed with transactional migration even if disk snapshot fails
      }
    }

    const appliedVersions: number[] = [];
    for (const migration of pending) {
      const start = Date.now();
      const checksum = crypto
        .createHash('sha256')
        .update(`${migration.version}:${migration.name}:${migration.sql.trim()}`)
        .digest('hex');

      this.withTransaction(() => {
        migration.apply(this);
        const durationMs = Math.max(1, Date.now() - start);
        const status = migration.version === 1 && hadLegacyVersion1Schema ? 'reconciled' : 'applied';
        runStmtOnDb(
          this.db,
          `INSERT INTO schema_migrations (version, name, description, checksum, applied_at, duration_ms, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(version) DO NOTHING`,
          [
            migration.version,
            migration.name,
            migration.description,
            checksum,
            new Date().toISOString(),
            durationMs,
            status,
          ]
        );
        this.dirty = true;
      });
      appliedVersions.push(migration.version);
    }

    this.setMeta('schema_version', String(LATEST_SCHEMA_VERSION));
    this.setMeta('last_migration_at', new Date().toISOString());

    return {
      appliedVersions,
      currentVersion: this.getCurrentSchemaVersion(),
      preUpdateBackupFolder,
    };
  }

  public getMigrationHistory(): {
    currentVersion: number;
    latestVersion: number;
    migrations: SchemaMigrationRecord[];
  } {
    const rows = queryAllOnDb<RawMigrationRow>(
      this.db,
      `SELECT version, name, description, checksum, applied_at, duration_ms, status
       FROM schema_migrations
       ORDER BY version DESC`
    );

    return {
      currentVersion: this.getCurrentSchemaVersion(),
      latestVersion: LATEST_SCHEMA_VERSION,
      migrations: rows.map((r) => ({
        version: Number(r.version),
        name: r.name,
        description: r.description,
        checksum: r.checksum,
        appliedAt: r.applied_at,
        durationMs: Number(r.duration_ms) || 0,
        status: r.status || 'applied',
      })),
    };
  }

  public withTransaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      this.inTransaction = false;
      if (this.dirty) {
        this.persistDatabase(true);
      }
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if SQLite already aborted
      }
      this.inTransaction = false;
      this.dirty = false;
      throw err;
    }
  }

  public getMeta(key: string): string | null {
    const row = queryOneOnDb<RawMetaRow>(
      this.db,
      'SELECT value FROM app_meta WHERE key = ?',
      [key]
    );
    return row ? row.value : null;
  }

  public setMeta(key: string, value: string): void {
    const now = new Date().toISOString();
    runStmtOnDb(
      this.db,
      `INSERT INTO app_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, now]
    );
    this.dirty = true;
    this.persistDatabase();
  }

  public createEmptyErpData(): ErpStoreData {
    return {
      store_settings: { main: this.createDefaultStoreSettings() },
      staff_directory: {},
      brands: {},
      suppliers: {},
      products: {},
      clients: {},
      quotes: {},
      sales: {},
      service_orders: {},
      time_entries: {},
      advances: {},
      commissions: {},
      cash_movements: {},
      cash_sessions: {},
      fiscal_invoices: {},
      stock_audits: {},
      stock_audit_items: {},
      xml_imports: {},
      marketplace_connections: {},
      marketplace_listings: {},
      marketplace_orders: {},
      marketplace_sync_logs: {},
      payment_transactions: {},
    };
  }

  public getDefaultMasterProfile(email = DEFAULT_ADMIN_EMAIL): SanitizedUserRecord {
    const now = new Date().toISOString();
    return {
      uid: MASTER_ADMIN_UID,
      username: 'Admin',
      email,
      name: 'Administrador Master',
      role: 'admin',
      specialty: 'Gestão Geral',
      cpf: '',
      phone: '',
      active: true,
      commissionSalePct: 0,
      commissionServicePct: 0,
      permissions: this.getDefaultPermissions('admin'),
      createdAt: now,
      updatedAt: now,
    };
  }

  // ---------- Users & Credentials ----------

  public getMasterUser(): StoredUserRecord | null {
    const row = queryOneOnDb<RawUserRow>(
      this.db,
      'SELECT * FROM users WHERE uid = ? OR is_master = 1 LIMIT 1',
      [MASTER_ADMIN_UID]
    );
    return row ? mapUserRow(row, this.getDefaultPermissions) : null;
  }

  public hasMasterPassword(): boolean {
    const master = this.getMasterUser();
    return Boolean(master && master.passwordHash);
  }

  public findUserByUid(uid: string): StoredUserRecord | null {
    const row = queryOneOnDb<RawUserRow>(
      this.db,
      'SELECT * FROM users WHERE uid = ? LIMIT 1',
      [uid]
    );
    return row ? mapUserRow(row, this.getDefaultPermissions) : null;
  }

  public findUserByLogin(identifier: string): StoredUserRecord | null {
    const clean = identifier.trim().toLowerCase();
    if (!clean) return null;
    const row = queryOneOnDb<RawUserRow>(
      this.db,
      `SELECT * FROM users
       WHERE LOWER(username) = ? OR (email != '' AND LOWER(email) = ?)
       LIMIT 1`,
      [clean, clean]
    );
    return row ? mapUserRow(row, this.getDefaultPermissions) : null;
  }

  public isUsernameTaken(username: string, excludeUid?: string): boolean {
    const clean = username.trim().toLowerCase();
    if (!clean) return false;
    const row = excludeUid
      ? queryOneOnDb<{ 1?: number }>(
          this.db,
          'SELECT 1 FROM users WHERE LOWER(username) = ? AND uid != ? LIMIT 1',
          [clean, excludeUid]
        )
      : queryOneOnDb<{ 1?: number }>(
          this.db,
          'SELECT 1 FROM users WHERE LOWER(username) = ? LIMIT 1',
          [clean]
        );
    return Boolean(row);
  }

  public isEmailTaken(email: string, excludeUid?: string): boolean {
    const clean = email.trim().toLowerCase();
    if (!clean) return false;
    const row = excludeUid
      ? queryOneOnDb<{ 1?: number }>(
          this.db,
          "SELECT 1 FROM users WHERE email != '' AND LOWER(email) = ? AND uid != ? LIMIT 1",
          [clean, excludeUid]
        )
      : queryOneOnDb<{ 1?: number }>(
          this.db,
          "SELECT 1 FROM users WHERE email != '' AND LOWER(email) = ? LIMIT 1",
          [clean]
        );
    return Boolean(row);
  }

  public countNonMasterUsers(): number {
    const row = queryOneOnDb<{ cnt: number }>(
      this.db,
      'SELECT COUNT(*) AS cnt FROM users WHERE uid != ? AND is_master = 0',
      [MASTER_ADMIN_UID]
    );
    return Number(row?.cnt || 0);
  }

  public listUsers(): StoredUserRecord[] {
    const rows = queryAllOnDb<RawUserRow>(
      this.db,
      'SELECT * FROM users ORDER BY LOWER(name) ASC'
    );
    return rows.map((r) => mapUserRow(r, this.getDefaultPermissions));
  }

  public upsertUser(user: StoredUserRecord): void {
    this.withTransaction(() => {
      runStmtOnDb(
        this.db,
        `INSERT INTO users (
          uid, username, email, name, role, specialty, cpf, phone, active,
          commission_sale_pct, commission_service_pct, permissions_json,
          password_hash, is_master, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uid) DO UPDATE SET
          username = excluded.username,
          email = excluded.email,
          name = excluded.name,
          role = excluded.role,
          specialty = excluded.specialty,
          cpf = excluded.cpf,
          phone = excluded.phone,
          active = excluded.active,
          commission_sale_pct = excluded.commission_sale_pct,
          commission_service_pct = excluded.commission_service_pct,
          permissions_json = excluded.permissions_json,
          password_hash = excluded.password_hash,
          is_master = excluded.is_master,
          updated_at = excluded.updated_at`,
        [
          user.uid,
          user.username,
          user.email.trim(),
          user.name,
          user.role,
          user.specialty,
          user.cpf,
          user.phone,
          user.active ? 1 : 0,
          user.commissionSalePct,
          user.commissionServicePct,
          JSON.stringify(user.permissions),
          user.passwordHash,
          user.isMaster ? 1 : 0,
          user.createdAt,
          user.updatedAt,
        ]
      );

      this.upsertRecord(
        'staff_directory',
        user.uid,
        sanitizeUser(user) as unknown as Record<string, unknown>
      );
      this.dirty = true;
    });
  }

  public setMasterPasswordHash(passwordHash: string, emailOverride?: string): StoredUserRecord {
    const now = new Date().toISOString();
    const existing = this.getMasterUser();
    const desiredEmail = (emailOverride ?? existing?.email ?? DEFAULT_ADMIN_EMAIL).trim();
    const safeEmail =
      desiredEmail && !this.isEmailTaken(desiredEmail, MASTER_ADMIN_UID) ? desiredEmail : '';

    const master: StoredUserRecord = existing
      ? {
          ...existing,
          uid: MASTER_ADMIN_UID,
          username: 'Admin',
          email: safeEmail,
          role: 'admin',
          active: true,
          permissions: this.getDefaultPermissions('admin'),
          passwordHash,
          isMaster: true,
          updatedAt: now,
        }
      : {
          ...this.getDefaultMasterProfile(safeEmail),
          passwordHash,
          isMaster: true,
        };

    this.upsertUser(master);
    return master;
  }

  public ensureMasterInDirectory(): void {
    const existingDir = this.getRecord('staff_directory', MASTER_ADMIN_UID);
    if (!existingDir) {
      const master = this.getMasterUser();
      const profile = master ? sanitizeUser(master) : this.getDefaultMasterProfile();
      this.upsertRecord('staff_directory', MASTER_ADMIN_UID, { ...profile });
    }
  }

  public ensureDefaultStoreSettings(): void {
    const existing = this.getRecord('store_settings', 'main');
    if (!existing) {
      this.upsertRecord('store_settings', 'main', this.createDefaultStoreSettings());
    }
  }

  // ---------- ERP Records ----------

  public getRecord(collection: ErpCollectionName, id: string): Record<string, unknown> | null {
    if (!isAllowedCollection(collection)) return null;
    const row = queryOneOnDb<{ data_json: string }>(
      this.db,
      'SELECT data_json FROM erp_records WHERE collection = ? AND id = ? LIMIT 1',
      [collection, id]
    );
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.data_json);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  public upsertRecord(
    collection: ErpCollectionName,
    id: string,
    data: Record<string, unknown>
  ): void {
    if (!isAllowedCollection(collection)) {
      throw new Error(`Coleção inválida: ${collection}`);
    }
    const clean = sanitizeJsonObject(data) as Record<string, unknown>;
    const updatedAt =
      typeof clean.updatedAt === 'string' && clean.updatedAt
        ? clean.updatedAt
        : new Date().toISOString();
    runStmtOnDb(
      this.db,
      `INSERT INTO erp_records (collection, id, data_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(collection, id) DO UPDATE SET
         data_json = excluded.data_json,
         updated_at = excluded.updated_at`,
      [collection, id, JSON.stringify(clean), updatedAt]
    );
    this.dataRevision += 1;
    this.dirty = true;
    this.persistDatabase();
  }

  public deleteRecord(collection: ErpCollectionName, id: string): void {
    if (!isAllowedCollection(collection)) {
      throw new Error(`Coleção inválida: ${collection}`);
    }
    runStmtOnDb(this.db, 'DELETE FROM erp_records WHERE collection = ? AND id = ?', [
      collection,
      id,
    ]);
    this.dataRevision += 1;
    this.dirty = true;
    this.persistDatabase();
  }

  public getDataRevision(): number {
    return this.dataRevision;
  }

  public bumpDataRevision(): number {
    this.dataRevision += 1;
    return this.dataRevision;
  }

  public listRecords(collection: ErpCollectionName): Array<{ id: string; data: Record<string, unknown> }> {
    if (!isAllowedCollection(collection)) return [];
    const rows = queryAllOnDb<{ id: string; data_json: string }>(
      this.db,
      'SELECT id, data_json FROM erp_records WHERE collection = ?',
      [collection]
    );
    const out: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const row of rows) {
      if (FORBIDDEN_KEYS.has(row.id)) continue;
      try {
        const parsed = JSON.parse(row.data_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          out.push({ id: row.id, data: parsed as Record<string, unknown> });
        }
      } catch {
        // ignore invalid json
      }
    }
    return out;
  }

  public saveMarketplaceToken(entry: {
    channel: string;
    accessToken: string;
    refreshToken?: string;
    shopId?: string;
    shopDomain?: string;
    sellerId?: string;
    expiresAt?: string;
    extra?: Record<string, unknown>;
  }): void {
    const now = new Date().toISOString();
    runStmtOnDb(
      this.db,
      `INSERT INTO marketplace_tokens (
        channel, access_token, refresh_token, shop_id, shop_domain, seller_id, expires_at, extra_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(channel) DO UPDATE SET
        access_token = excluded.access_token,
        refresh_token = excluded.refresh_token,
        shop_id = excluded.shop_id,
        shop_domain = excluded.shop_domain,
        seller_id = excluded.seller_id,
        expires_at = excluded.expires_at,
        extra_json = excluded.extra_json,
        updated_at = excluded.updated_at`,
      [
        entry.channel,
        entry.accessToken,
        entry.refreshToken || '',
        entry.shopId || '',
        entry.shopDomain || '',
        entry.sellerId || '',
        entry.expiresAt || '',
        JSON.stringify(entry.extra || {}),
        now,
      ]
    );
    this.dataRevision += 1;
    this.dirty = true;
    this.persistDatabase();
  }

  public getMarketplaceToken(channel: string): {
    channel: string;
    accessToken: string;
    refreshToken: string;
    shopId: string;
    shopDomain: string;
    sellerId: string;
    expiresAt: string;
    extra: Record<string, unknown>;
    updatedAt: string;
  } | null {
    if (!this.tableExists('marketplace_tokens')) return null;
    const row = queryOneOnDb<{
      channel: string;
      access_token: string;
      refresh_token: string;
      shop_id: string;
      shop_domain: string;
      seller_id: string;
      expires_at: string;
      extra_json: string;
      updated_at: string;
    }>(this.db, 'SELECT * FROM marketplace_tokens WHERE channel = ? LIMIT 1', [channel]);
    if (!row) return null;
    let extra: Record<string, unknown> = {};
    try {
      extra = JSON.parse(row.extra_json || '{}') as Record<string, unknown>;
    } catch {
      extra = {};
    }
    return {
      channel: row.channel,
      accessToken: row.access_token || '',
      refreshToken: row.refresh_token || '',
      shopId: row.shop_id || '',
      shopDomain: row.shop_domain || '',
      sellerId: row.seller_id || '',
      expiresAt: row.expires_at || '',
      extra,
      updatedAt: row.updated_at,
    };
  }

  public deleteMarketplaceToken(channel: string): void {
    if (!this.tableExists('marketplace_tokens')) return;
    runStmtOnDb(this.db, 'DELETE FROM marketplace_tokens WHERE channel = ?', [channel]);
    this.dataRevision += 1;
    this.dirty = true;
    this.persistDatabase();
  }

  public countCollection(collection: ErpCollectionName): number {
    if (!isAllowedCollection(collection)) return 0;
    const row = queryOneOnDb<{ cnt: number }>(
      this.db,
      'SELECT COUNT(*) AS cnt FROM erp_records WHERE collection = ?',
      [collection]
    );
    return Number(row?.cnt || 0);
  }

  public readAllCollections(): ErpStoreData {
    const result = this.createEmptyErpData();
    const rows = queryAllOnDb<RawErpRow>(
      this.db,
      'SELECT collection, id, data_json FROM erp_records'
    );
    for (const row of rows) {
      if (!isAllowedCollection(row.collection)) continue;
      if (FORBIDDEN_KEYS.has(row.id)) continue;
      try {
        const parsed = JSON.parse(row.data_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          result[row.collection][row.id] = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore corrupted JSON row
      }
    }
    if (!result.store_settings.main) {
      result.store_settings.main = this.createDefaultStoreSettings();
    }
    return result;
  }

  public buildPortableJsonBackup(): {
    payload: {
      format: 'voltstore-erp-backup';
      version: 1;
      schemaVersion: number;
      exportedAt: string;
      mode: 'sqlite';
      database: 'sqlite';
      counts: Record<string, number>;
      collections: Record<string, Record<string, unknown>>;
    };
    totalDocs: number;
  } {
    this.ensureMasterInDirectory();
    const erp = this.readAllCollections();
    const collections: Record<string, Record<string, unknown>> = {};
    const counts: Record<string, number> = {};
    let totalDocs = 0;

    for (const colName of ALLOWED_COLLECTIONS) {
      const sanitizedCol: Record<string, unknown> = {};
      const entries = Object.entries(erp[colName] || {});
      for (const [docId, docVal] of entries) {
        if (FORBIDDEN_KEYS.has(docId)) continue;
        sanitizedCol[docId] = sanitizeJsonObject(docVal);
      }
      const len = Object.keys(sanitizedCol).length;
      collections[colName] = sanitizedCol;
      counts[colName] = len;
      totalDocs += len;
    }

    return {
      payload: {
        format: 'voltstore-erp-backup',
        version: 1,
        schemaVersion: this.getCurrentSchemaVersion(),
        exportedAt: new Date().toISOString(),
        mode: 'sqlite',
        database: 'sqlite',
        counts,
        collections,
      },
      totalDocs,
    };
  }

  // ---------- Separated Backup Folders, Dual Snapshots (.db + .json) & Daily Policy ----------

  public getBackupPolicy(): BackupPolicyConfig {
    const raw = this.getMeta('backup_policy_v1');
    if (!raw) return { ...DEFAULT_BACKUP_POLICY };
    try {
      const parsed = JSON.parse(raw) as Partial<BackupPolicyConfig>;
      return {
        dailyEnabled:
          typeof parsed.dailyEnabled === 'boolean'
            ? parsed.dailyEnabled
            : DEFAULT_BACKUP_POLICY.dailyEnabled,
        retentionDays: Math.min(
          365,
          Math.max(1, Math.round(Number(parsed.retentionDays) || DEFAULT_BACKUP_POLICY.retentionDays))
        ),
        hourLocal: Math.min(
          23,
          Math.max(0, Math.round(Number(parsed.hourLocal ?? DEFAULT_BACKUP_POLICY.hourLocal)))
        ),
        lastDailyRunDate:
          typeof parsed.lastDailyRunDate === 'string' ? parsed.lastDailyRunDate : '',
        lastDailyAt: typeof parsed.lastDailyAt === 'string' ? parsed.lastDailyAt : '',
        lastDailyFolder: typeof parsed.lastDailyFolder === 'string' ? parsed.lastDailyFolder : '',
        lastDailyStatus:
          typeof parsed.lastDailyStatus === 'string' ? parsed.lastDailyStatus : 'pending',
      };
    } catch {
      return { ...DEFAULT_BACKUP_POLICY };
    }
  }

  public updateBackupPolicy(partial: {
    dailyEnabled?: boolean;
    retentionDays?: number;
    hourLocal?: number;
  }): BackupPolicyConfig {
    const current = this.getBackupPolicy();
    const next: BackupPolicyConfig = {
      ...current,
      dailyEnabled:
        typeof partial.dailyEnabled === 'boolean' ? partial.dailyEnabled : current.dailyEnabled,
      retentionDays:
        partial.retentionDays !== undefined
          ? Math.min(365, Math.max(1, Math.round(Number(partial.retentionDays) || 30)))
          : current.retentionDays,
      hourLocal:
        partial.hourLocal !== undefined
          ? Math.min(23, Math.max(0, Math.round(Number(partial.hourLocal))))
          : current.hourLocal,
    };
    this.setMeta('backup_policy_v1', JSON.stringify(next));
    if (next.dailyEnabled) {
      this.pruneDailyBackups(next.retentionDays);
    }
    return next;
  }

  public createBackupSnapshot(
    category: BackupCategory,
    notes = '',
    folderSuffix?: string
  ): BackupSnapshotRecord {
    if (!isBackupCategory(category)) {
      throw new Error('Categoria de backup inválida.');
    }
    if (this.inTransaction) {
      throw new Error('Não é possível criar snapshot SQLite dentro de uma transação ativa.');
    }

    this.ensureBackupDirectories();
    const categoryDir = resolveConfinedPath(this.backupsRootDir, category);
    const now = new Date();
    const folderName = formatFolderTimestamp(now, folderSuffix);
    if (!isSafeBackupFolderName(folderName)) {
      throw new Error('Nome de pasta de backup inválido.');
    }

    const targetDir = resolveConfinedPath(categoryDir, folderName);
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });

    const dbBackupPath = resolveConfinedPath(targetDir, 'voltstore.db');
    const jsonBackupPath = resolveConfinedPath(targetDir, 'voltstore-backup.json');

    // Compact in-memory database before exporting consistent binary snapshot
    this.db.exec('VACUUM');
    const snapshotBuffer = Buffer.from(this.db.export());
    writeBufferAtomically(dbBackupPath, snapshotBuffer);

    const dbBytes = snapshotBuffer.length;
    const dbSha256 = crypto.createHash('sha256').update(snapshotBuffer).digest('hex');

    const { payload, totalDocs } = this.buildPortableJsonBackup();
    const jsonContent = JSON.stringify(payload, null, 2);
    writeBufferAtomically(jsonBackupPath, jsonContent, 'utf-8');
    const jsonBytes = Buffer.byteLength(jsonContent, 'utf8');

    const userCountRow = queryOneOnDb<{ cnt: number }>(
      this.db,
      'SELECT COUNT(*) AS cnt FROM users'
    );
    const userCount = Number(userCountRow?.cnt || 0);

    const id = `${category}:${folderName}`;
    const createdAt = now.toISOString();
    const schemaVersion = this.getCurrentSchemaVersion();

    this.withTransaction(() => {
      runStmtOnDb(
        this.db,
        `INSERT INTO backup_history (
          id, category, folder_name, created_at, schema_version,
          db_bytes, json_bytes, db_sha256, notes, record_count, user_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          db_bytes = excluded.db_bytes,
          json_bytes = excluded.json_bytes,
          db_sha256 = excluded.db_sha256,
          notes = excluded.notes,
          record_count = excluded.record_count,
          user_count = excluded.user_count`,
        [
          id,
          category,
          folderName,
          createdAt,
          schemaVersion,
          dbBytes,
          jsonBytes,
          dbSha256,
          notes.slice(0, 240),
          totalDocs,
          userCount,
        ]
      );

      if (category === 'daily') {
        const policy = this.getBackupPolicy();
        const updatedPolicy: BackupPolicyConfig = {
          ...policy,
          lastDailyRunDate: getLocalDateKey(now),
          lastDailyAt: createdAt,
          lastDailyFolder: folderName,
          lastDailyStatus: 'ok',
        };
        this.setMeta('backup_policy_v1', JSON.stringify(updatedPolicy));
      }
      this.dirty = true;
    });

    if (category === 'daily') {
      const policy = this.getBackupPolicy();
      this.pruneDailyBackups(policy.retentionDays);
    }

    return {
      id,
      category,
      folderName,
      createdAt,
      schemaVersion,
      dbBytes,
      jsonBytes,
      dbSha256,
      notes: notes.slice(0, 240),
      hasDbFile: true,
      hasJsonFile: true,
      recordCount: totalDocs,
      userCount,
    };
  }

  public pruneDailyBackups(retentionDays: number): number {
    const keepCount = Math.min(365, Math.max(1, Math.round(retentionDays || 30)));
    const dailyDir = resolveConfinedPath(this.backupsRootDir, 'daily');
    if (!fs.existsSync(dailyDir)) return 0;

    const entries = fs
      .readdirSync(dailyDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isSafeBackupFolderName(d.name))
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a));

    const toDelete = entries.slice(keepCount);
    let removed = 0;
    for (const folderName of toDelete) {
      try {
        const target = resolveConfinedPath(dailyDir, folderName);
        fs.rmSync(target, { recursive: true, force: true });
        runStmtOnDb(
          this.db,
          'DELETE FROM backup_history WHERE category = ? AND folder_name = ?',
          ['daily', folderName]
        );
        removed += 1;
      } catch {
        // Skip locked folder
      }
    }
    if (removed > 0) {
      this.dirty = true;
      this.persistDatabase();
    }
    return removed;
  }

  public runDailyBackupIfDue(force = false): {
    ran: boolean;
    snapshot?: BackupSnapshotRecord;
    pruned: number;
  } {
    const policy = this.getBackupPolicy();
    if (!force && !policy.dailyEnabled) {
      return { ran: false, pruned: 0 };
    }

    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const currentHour = now.getHours();

    if (!force) {
      if (policy.lastDailyRunDate === todayKey) {
        return { ran: false, pruned: 0 };
      }
      if (currentHour < policy.hourLocal) {
        return { ran: false, pruned: 0 };
      }
    }

    const snapshot = this.createBackupSnapshot(
      'daily',
      force ? 'Backup diário disparado manualmente' : 'Backup automático diário agendado'
    );
    const pruned = this.pruneDailyBackups(policy.retentionDays);
    return { ran: true, snapshot, pruned };
  }

  public syncBackupHistoryFromDisk(): void {
    this.ensureBackupDirectories();
    const seenIds = new Set<string>();
    let changed = false;

    for (const category of BACKUP_CATEGORIES) {
      const catDir = resolveConfinedPath(this.backupsRootDir, category);
      const dirs = fs
        .readdirSync(catDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && isSafeBackupFolderName(d.name));

      for (const dir of dirs) {
        const folderPath = resolveConfinedPath(catDir, dir.name);
        const dbFile = resolveConfinedPath(folderPath, 'voltstore.db');
        const jsonFile = resolveConfinedPath(folderPath, 'voltstore-backup.json');
        const hasDb = fs.existsSync(dbFile);
        const hasJson = fs.existsSync(jsonFile);
        if (!hasDb && !hasJson) continue;

        const id = `${category}:${dir.name}`;
        seenIds.add(id);

        const existing = queryOneOnDb<{ id: string }>(
          this.db,
          'SELECT id FROM backup_history WHERE id = ? LIMIT 1',
          [id]
        );
        if (!existing) {
          const stat = fs.statSync(hasDb ? dbFile : jsonFile);
          const dbBytes = hasDb ? fs.statSync(dbFile).size : 0;
          const jsonBytes = hasJson ? fs.statSync(jsonFile).size : 0;
          const dbSha256 = hasDb
            ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
            : '';
          const defaultNote =
            category === 'daily'
              ? 'Backup diário em disco'
              : category === 'pre-update'
                ? 'Snapshot pré-atualização em disco'
                : 'Backup manual em disco';

          runStmtOnDb(
            this.db,
            `INSERT INTO backup_history (
              id, category, folder_name, created_at, schema_version,
              db_bytes, json_bytes, db_sha256, notes, record_count, user_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING`,
            [
              id,
              category,
              dir.name,
              stat.mtime.toISOString(),
              this.getCurrentSchemaVersion(),
              dbBytes,
              jsonBytes,
              dbSha256,
              defaultNote,
              0,
              0,
            ]
          );
          changed = true;
        }
      }
    }

    const dbRows = queryAllOnDb<{ id: string }>(this.db, 'SELECT id FROM backup_history');
    for (const row of dbRows) {
      if (!seenIds.has(row.id)) {
        runStmtOnDb(this.db, 'DELETE FROM backup_history WHERE id = ?', [row.id]);
        changed = true;
      }
    }

    if (changed) {
      this.dirty = true;
      this.persistDatabase();
    }
  }

  public listBackups(categoryFilter?: BackupCategory): BackupSnapshotRecord[] {
    this.syncBackupHistoryFromDisk();
    const rows = categoryFilter
      ? queryAllOnDb<RawBackupHistoryRow>(
          this.db,
          `SELECT * FROM backup_history
           WHERE category = ?
           ORDER BY created_at DESC`,
          [categoryFilter]
        )
      : queryAllOnDb<RawBackupHistoryRow>(
          this.db,
          `SELECT * FROM backup_history
           ORDER BY created_at DESC`
        );

    const result: BackupSnapshotRecord[] = [];
    for (const row of rows) {
      if (!isBackupCategory(row.category) || !isSafeBackupFolderName(row.folder_name)) {
        continue;
      }
      const catDir = resolveConfinedPath(this.backupsRootDir, row.category);
      const folderDir = resolveConfinedPath(catDir, row.folder_name);
      const dbPath = resolveConfinedPath(folderDir, 'voltstore.db');
      const jsonPath = resolveConfinedPath(folderDir, 'voltstore-backup.json');
      const hasDbFile = fs.existsSync(dbPath);
      const hasJsonFile = fs.existsSync(jsonPath);
      if (!hasDbFile && !hasJsonFile) continue;

      result.push({
        id: row.id,
        category: row.category,
        folderName: row.folder_name,
        createdAt: row.created_at,
        schemaVersion: Number(row.schema_version) || 1,
        dbBytes: Number(row.db_bytes) || (hasDbFile ? fs.statSync(dbPath).size : 0),
        jsonBytes: Number(row.json_bytes) || (hasJsonFile ? fs.statSync(jsonPath).size : 0),
        dbSha256: row.db_sha256 || '',
        notes: row.notes || '',
        hasDbFile,
        hasJsonFile,
        recordCount: Number(row.record_count) || 0,
        userCount: Number(row.user_count) || 0,
      });
    }
    return result;
  }

  public resolveBackupArtifact(
    category: string,
    folderName: string,
    format: 'db' | 'json'
  ): { filePath: string; downloadName: string } {
    if (!isBackupCategory(category)) {
      throw new Error('Categoria de backup inválida.');
    }
    if (!isSafeBackupFolderName(folderName)) {
      throw new Error('Identificador de backup inválido.');
    }
    const catDir = resolveConfinedPath(this.backupsRootDir, category);
    const folderDir = resolveConfinedPath(catDir, folderName);
    const targetName = format === 'db' ? 'voltstore.db' : 'voltstore-backup.json';
    const filePath = resolveConfinedPath(folderDir, targetName);
    if (!fs.existsSync(filePath)) {
      throw new Error('Arquivo de backup não encontrado nesta pasta.');
    }
    const downloadName =
      format === 'db'
        ? `voltstore-${category}-${folderName}.db`
        : `voltstore-${category}-${folderName}.json`;
    return { filePath, downloadName };
  }

  public getBackupOverview(): {
    databaseEngine: 'sqlite';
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
  } {
    const backups = this.listBackups();
    const countsByCategory: Record<BackupCategory, number> = {
      daily: 0,
      manual: 0,
      'pre-update': 0,
    };
    for (const b of backups) {
      countsByCategory[b.category] += 1;
    }

    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(this.dbPath).size;
    } catch {
      dbSizeBytes = 0;
    }

    return {
      databaseEngine: 'sqlite',
      dbSizeBytes,
      schemaVersion: this.getCurrentSchemaVersion(),
      latestSchemaVersion: LATEST_SCHEMA_VERSION,
      isCustomDataDir: this.isCustomDataDir,
      folders: {
        daily: 'backups/daily',
        manual: 'backups/manual',
        preUpdate: 'backups/pre-update',
      },
      countsByCategory,
      policy: this.getBackupPolicy(),
      backups,
    };
  }

  // ---------- Full Restore (SQLite .db preserving users/passwords OR JSON backup) ----------

  public restoreCollectionsAndSyncUsers(
    targetData: ErpStoreData,
    mode: 'merge' | 'replace',
    snapshotNotes?: string
  ): { preUpdateFolder: string } {
    const snap = this.createBackupSnapshot(
      'pre-update',
      snapshotNotes ||
        (mode === 'replace'
          ? 'Snapshot automático antes de substituir todos os registros (.json)'
          : 'Snapshot automático antes de mesclar backup (.json)')
    );

    this.withTransaction(() => {
      if (mode === 'replace') {
        this.db.exec('DELETE FROM erp_records');
      }
      for (const col of ALLOWED_COLLECTIONS) {
        const entries = Object.entries(targetData[col] || {});
        for (const [docId, docVal] of entries) {
          if (FORBIDDEN_KEYS.has(docId)) continue;
          this.upsertRecord(col, docId, docVal);
        }
      }

      this.ensureDefaultStoreSettings();
      this.ensureMasterInDirectory();

      // Sync non-master users' profile metadata & permissions without wiping password hashes
      const existingUsers = this.listUsers();
      const now = new Date().toISOString();
      for (const u of existingUsers) {
        if (u.isMaster || u.uid === MASTER_ADMIN_UID) continue;
        const restored = targetData.staff_directory[u.uid];
        if (!restored || typeof restored !== 'object') continue;
        const nextRole = VALID_ROLES.includes(restored.role as ServerUserRole)
          ? (restored.role as ServerUserRole)
          : u.role;
        const candidateEmail =
          typeof restored.email === 'string' ? restored.email.trim() : u.email;
        const safeEmail =
          candidateEmail && !this.isEmailTaken(candidateEmail, u.uid) ? candidateEmail : u.email;
        this.upsertUser({
          ...u,
          name:
            typeof restored.name === 'string' && restored.name.trim()
              ? restored.name.trim()
              : u.name,
          email: safeEmail,
          role: nextRole,
          specialty: typeof restored.specialty === 'string' ? restored.specialty : u.specialty,
          active: typeof restored.active === 'boolean' ? restored.active : u.active,
          commissionSalePct:
            restored.commissionSalePct !== undefined
              ? Number(restored.commissionSalePct) || 0
              : u.commissionSalePct,
          commissionServicePct:
            restored.commissionServicePct !== undefined
              ? Number(restored.commissionServicePct) || 0
              : u.commissionServicePct,
          permissions:
            restored.permissions && typeof restored.permissions === 'object'
              ? { ...u.permissions, ...(restored.permissions as ServerPermissionsMap) }
              : u.permissions,
          updatedAt: now,
        });
      }
      this.dirty = true;
    });

    return { preUpdateFolder: snap.folderName };
  }

  public inspectSqliteBuffer(buffer: Buffer): {
    userCount: number;
    recordCount: number;
    schemaVersion: number;
    hasMasterAdmin: boolean;
  } {
    if (!Buffer.isBuffer(buffer) || buffer.length < 1024 || buffer.length > 50 * 1024 * 1024) {
      throw new Error('Arquivo SQLite (.db) inválido ou fora do limite de 50 MB.');
    }
    const magic = buffer.subarray(0, 16).toString('utf8');
    if (magic !== 'SQLite format 3\0') {
      throw new Error('O arquivo enviado não possui assinatura válida de banco SQLite 3.');
    }

    let stagingDb: SqlJsDatabase | null = null;
    try {
      stagingDb = new this.SQL.Database(normalizeSqliteBytesForSqlJs(buffer));
      const check = queryOneOnDb<{ quick_check?: string }>(stagingDb, 'PRAGMA quick_check');
      if (!check || check.quick_check !== 'ok') {
        throw new Error('Falha na verificação de integridade do arquivo SQLite.');
      }

      const tables = queryAllOnDb<{ name: string }>(
        stagingDb,
        "SELECT name FROM sqlite_master WHERE type = 'table'"
      );
      const tableSet = new Set(tables.map((t) => t.name));
      if (!tableSet.has('users') || !tableSet.has('erp_records') || !tableSet.has('app_meta')) {
        throw new Error(
          'Este arquivo SQLite não pertence ao VoltStore ERP (tabelas essenciais ausentes).'
        );
      }

      const userCountRow = queryOneOnDb<{ cnt: number }>(
        stagingDb,
        'SELECT COUNT(*) AS cnt FROM users'
      );
      const recordCountRow = queryOneOnDb<{ cnt: number }>(
        stagingDb,
        'SELECT COUNT(*) AS cnt FROM erp_records'
      );
      const masterRow = queryOneOnDb<{ 1?: number }>(
        stagingDb,
        "SELECT 1 FROM users WHERE (uid = ? OR is_master = 1) AND password_hash != '' LIMIT 1",
        [MASTER_ADMIN_UID]
      );

      let schemaVersion = 1;
      if (tableSet.has('schema_migrations')) {
        const verRow = queryOneOnDb<{ ver: number }>(
          stagingDb,
          'SELECT COALESCE(MAX(version), 1) AS ver FROM schema_migrations'
        );
        schemaVersion = Number(verRow?.ver || 1);
      }

      const userCount = Number(userCountRow?.cnt || 0);
      const recordCount = Number(recordCountRow?.cnt || 0);
      if (userCount === 0 || !masterRow) {
        throw new Error('O banco enviado não contém um Administrador Master válido.');
      }

      return {
        userCount,
        recordCount,
        schemaVersion,
        hasMasterAdmin: Boolean(masterRow),
      };
    } finally {
      try {
        stagingDb?.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  public restoreFromSqliteBuffer(
    buffer: Buffer,
    notes = 'Snapshot automático antes de restauração completa (.db)'
  ): {
    userCount: number;
    recordCount: number;
    restoredFromSchemaVersion: number;
    currentSchemaVersion: number;
    preUpdateFolder: string;
  } {
    const info = this.inspectSqliteBuffer(buffer);
    const preSnap = this.createBackupSnapshot('pre-update', notes, 'before-restore');

    let stagingDb: SqlJsDatabase | null = null;
    try {
      stagingDb = new this.SQL.Database(normalizeSqliteBytesForSqlJs(buffer));
      const usersRows = queryAllOnDb<RawUserRow>(stagingDb, 'SELECT * FROM users');
      const erpRows = queryAllOnDb<RawErpRow>(
        stagingDb,
        'SELECT collection, id, data_json, updated_at FROM erp_records'
      );
      const metaRows = queryAllOnDb<RawMetaRow>(
        stagingDb,
        'SELECT key, value, updated_at FROM app_meta'
      );

      const tables = queryAllOnDb<{ name: string }>(
        stagingDb,
        "SELECT name FROM sqlite_master WHERE type = 'table'"
      );
      const hasMigrationsTable = tables.some((t) => t.name === 'schema_migrations');
      const migrationRows = hasMigrationsTable
        ? queryAllOnDb<RawMigrationRow>(
            stagingDb,
            'SELECT version, name, description, checksum, applied_at, duration_ms, status FROM schema_migrations'
          )
        : [];

      stagingDb.close();
      stagingDb = null;

      // Preserve current backup policy metadata if older backup didn't define it
      const currentPolicyMeta = this.getMeta('backup_policy_v1');

      this.withTransaction(() => {
        this.db.exec('DELETE FROM users');
        this.db.exec('DELETE FROM erp_records');
        this.db.exec('DELETE FROM app_meta');
        this.db.exec('DELETE FROM schema_migrations');

        const insertUser = this.db.prepare(
          `INSERT INTO users (
            uid, username, email, name, role, specialty, cpf, phone, active,
            commission_sale_pct, commission_service_pct, permissions_json,
            password_hash, is_master, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        try {
          for (const u of usersRows) {
            if (!u.uid || !u.username || !u.password_hash) continue;
            insertUser.run([
              u.uid,
              u.username,
              u.email || '',
              u.name || u.username,
              u.role || 'vendedor',
              u.specialty || '',
              u.cpf || '',
              u.phone || '',
              u.active ? 1 : 0,
              Number(u.commission_sale_pct) || 0,
              Number(u.commission_service_pct) || 0,
              u.permissions_json || '{}',
              u.password_hash,
              u.is_master ? 1 : 0,
              u.created_at || new Date().toISOString(),
              u.updated_at || new Date().toISOString(),
            ]);
          }
        } finally {
          insertUser.free();
        }

        const insertRecord = this.db.prepare(
          `INSERT INTO erp_records (collection, id, data_json, updated_at)
           VALUES (?, ?, ?, ?)`
        );
        try {
          for (const r of erpRows) {
            if (!isAllowedCollection(r.collection) || FORBIDDEN_KEYS.has(r.id)) continue;
            insertRecord.run([
              r.collection,
              r.id,
              r.data_json,
              r.updated_at || new Date().toISOString(),
            ]);
          }
        } finally {
          insertRecord.free();
        }

        const insertMeta = this.db.prepare(
          `INSERT INTO app_meta (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        );
        try {
          for (const m of metaRows) {
            if (!m.key) continue;
            insertMeta.run([m.key, m.value, m.updated_at || new Date().toISOString()]);
          }
          if (currentPolicyMeta && !metaRows.some((m) => m.key === 'backup_policy_v1')) {
            insertMeta.run(['backup_policy_v1', currentPolicyMeta, new Date().toISOString()]);
          }
        } finally {
          insertMeta.free();
        }

        const insertMigration = this.db.prepare(
          `INSERT INTO schema_migrations (version, name, description, checksum, applied_at, duration_ms, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        try {
          for (const mig of migrationRows) {
            insertMigration.run([
              mig.version,
              mig.name,
              mig.description,
              mig.checksum,
              mig.applied_at,
              Number(mig.duration_ms) || 0,
              mig.status || 'applied',
            ]);
          }
        } finally {
          insertMigration.free();
        }

        this.dirty = true;
      });

      // Automatically upgrade older restored .db files to current schema version
      this.runMigrations(false);
      this.ensureDefaultStoreSettings();
      this.ensureMasterInDirectory();
      this.syncBackupHistoryFromDisk();
      this.persistDatabase(true);

      return {
        userCount: info.userCount,
        recordCount: info.recordCount,
        restoredFromSchemaVersion: info.schemaVersion,
        currentSchemaVersion: this.getCurrentSchemaVersion(),
        preUpdateFolder: preSnap.folderName,
      };
    } finally {
      try {
        stagingDb?.close();
      } catch {
        // Ignore close error
      }
    }
  }
}
