// Camada única de persistência do VoltStore ERP (API Express + SQLite no servidor Node)

let sessionTokenInMemory: string | null = null;
const storeListeners = new Set<() => void>();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleDbError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`ERP DB Error [${operationType}${path ? ` ${path}` : ''}]:`, message);
  throw new Error(message || 'Falha ao comunicar com o banco de dados SQLite.');
}

export function setOperatorSessionToken(token: string | null) {
  sessionTokenInMemory = token;
}

export function getOperatorSessionToken(): string | null {
  return sessionTokenInMemory;
}

export function isOperatorSession(): boolean {
  return Boolean(sessionTokenInMemory);
}

export function subscribeOperatorStoreChange(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function notifyOperatorStoreChange() {
  storeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export async function getApiAuthHeaders(): Promise<Record<string, string>> {
  if (!sessionTokenInMemory) return {};
  return { Authorization: `Bearer ${sessionTokenInMemory}` };
}

export interface ErpDocRef {
  __erpRef: true;
  collectionName: string;
  id: string;
  subCollection?: string;
  subId?: string;
}

export function erpDoc(
  collectionName: string,
  id: string,
  subCollection?: string,
  subId?: string
): ErpDocRef {
  return { __erpRef: true, collectionName, id, subCollection, subId };
}

export function erpServerTimestamp(): unknown {
  return { __op: 'serverTimestamp' };
}

export function erpIncrement(n: number): unknown {
  return { __op: 'increment', value: n };
}

interface CommitOp {
  type: 'set' | 'update' | 'delete';
  collection: string;
  id: string;
  data?: Record<string, unknown>;
  merge?: boolean;
}

async function sendCommit(ops: CommitOp[]): Promise<void> {
  if (!sessionTokenInMemory) {
    throw new Error('Sessão expirada. Faça login novamente para continuar.');
  }
  const resp = await fetch('/api/erp/commit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionTokenInMemory}`,
    },
    body: JSON.stringify({ ops }),
  });
  const json = (await resp.json().catch(() => ({}))) as { error?: string };
  if (!resp.ok) {
    throw new Error(json.error || 'Falha ao salvar alteração no banco de dados.');
  }
  notifyOperatorStoreChange();
}

export async function erpSetDoc(
  ref: ErpDocRef,
  data: Record<string, unknown>,
  options?: { merge?: boolean }
): Promise<void> {
  await sendCommit([
    {
      type: 'set',
      collection: ref.collectionName,
      id: ref.id,
      data,
      merge: Boolean(options?.merge),
    },
  ]);
}

export async function erpUpdateDoc(
  ref: ErpDocRef,
  data: Record<string, unknown>
): Promise<void> {
  await sendCommit([
    {
      type: 'update',
      collection: ref.collectionName,
      id: ref.id,
      data,
    },
  ]);
}

export function erpWriteBatch() {
  const ops: CommitOp[] = [];
  const resolveTarget = (ref: ErpDocRef) =>
    ref.subCollection && ref.subId
      ? { collection: 'stock_audit_items', id: `${ref.id}__${ref.subId}` }
      : { collection: ref.collectionName, id: ref.id };

  return {
    set(ref: ErpDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) {
      const target = resolveTarget(ref);
      ops.push({
        type: 'set',
        collection: target.collection,
        id: target.id,
        data: ref.subCollection ? { auditId: ref.id, ...data } : data,
        merge: Boolean(options?.merge),
      });
    },
    update(ref: ErpDocRef, data: Record<string, unknown>) {
      const target = resolveTarget(ref);
      ops.push({
        type: 'update',
        collection: target.collection,
        id: target.id,
        data,
      });
    },
    delete(ref: ErpDocRef) {
      const target = resolveTarget(ref);
      ops.push({
        type: 'delete',
        collection: target.collection,
        id: target.id,
      });
    },
    async commit() {
      if (ops.length === 0) return;
      await sendCommit(ops);
    },
  };
}
