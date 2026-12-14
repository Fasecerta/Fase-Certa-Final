import React, { useMemo, useState } from 'react';
import {
  ClipboardCheck,
  FileUp,
  MapPin,
  Package,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Tag,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  erpUpdateDoc,
  erpWriteBatch,
  getApiAuthHeaders,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import { formatBRL, formatLocation, generateDocId } from '../lib/format';
import { Brand, Product, StockAudit, STORE_NICHES, Supplier } from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

interface XmlParsedItem {
  code: string;
  ean: string;
  name: string;
  ncm: string;
  unit: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  salePrice: number;
  brandId: string;
  aisle: string;
  shelf: string;
  bin: string;
  minStock: number;
}

interface XmlParsedResult {
  nfeKey: string;
  nfeNumber: string;
  supplier: {
    cnpj: string;
    name: string;
    tradeName: string;
    phone: string;
    address: string;
  };
  items: XmlParsedItem[];
  totalValue: number;
}

export function StockModule({
  products,
  brands,
  suppliers,
  audits,
  onToast,
  onPrint,
}: {
  products: Product[];
  brands: Brand[];
  suppliers: Supplier[];
  audits: StockAudit[];
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
}) {
  const { currentUserUid, currentUserName, hasPermission } = useAuth();
  const canManage = hasPermission('canManageStock');
  const canBalance = hasPermission('canDoInventoryBalance');

  const [tab, setTab] = useState<'produtos' | 'xml' | 'marcas' | 'balanco' | 'compras'>('produtos');
  const [search, setSearch] = useState('');
  const [showLowOnly, setShowLowOnly] = useState(false);

  // Form Produto
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showProdForm, setShowProdForm] = useState(false);
  const [prodForm, setProdForm] = useState({
    sku: '',
    barcode: '',
    name: '',
    brandId: '',
    supplierId: '',
    ncm: '',
    unit: 'UN',
    costPrice: 0,
    salePrice: 0,
    stockQty: 0,
    minStock: 5,
    idealStock: 15,
    aisle: '',
    shelf: '',
    bin: '',
    category: 'Materiais Elétricos',
    description: '',
    showInStore: true,
  });

  // Form Marca & Fornecedor
  const [brandName, setBrandName] = useState('');
  const [supplierForm, setSupplierForm] = useState({
    id: '',
    name: '',
    cnpj: '',
    phone: '',
    email: '',
    address: '',
    notes: '',
  });

  // Importação XML
  const [xmlData, setXmlData] = useState<XmlParsedResult | null>(null);
  const [xmlLoading, setXmlLoading] = useState(false);
  const [xmlDefaultMargin, setXmlDefaultMargin] = useState(45);

  // Balanço de Estoque
  const [auditTitle, setAuditTitle] = useState(`Balanço Geral ${new Date().toLocaleDateString('pt-BR')}`);
  const [auditNotes, setAuditNotes] = useState('');
  const [countedMap, setCountedMap] = useState<Record<string, number>>({});
  const [savingAudit, setSavingAudit] = useState(false);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (showLowOnly && p.stockQty > p.minStock) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brandName || '').toLowerCase().includes(q) ||
        (p.aisle || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, showLowOnly]);

  const lowStockItems = useMemo(() => {
    return products
      .filter((p) => p.active && p.stockQty <= p.minStock)
      .map((p) => ({
        ...p,
        suggestedBuy: Math.max(1, (p.idealStock || p.minStock * 2 || 10) - p.stockQty),
      }));
  }, [products]);

  const resetProdForm = () => {
    setEditingId(null);
    setProdForm({
      sku: '',
      barcode: '',
      name: '',
      brandId: '',
      supplierId: '',
      ncm: '',
      unit: 'UN',
      costPrice: 0,
      salePrice: 0,
      stockQty: 0,
      minStock: 5,
      idealStock: 15,
      aisle: '',
      shelf: '',
      bin: '',
      category: 'Materiais Elétricos',
      description: '',
      showInStore: true,
    });
  };

  const openEditProduct = (p: Product) => {
    setEditingId(p.id);
    setProdForm({
      sku: p.sku,
      barcode: p.barcode || '',
      name: p.name,
      brandId: p.brandId || '',
      supplierId: p.supplierId || '',
      ncm: p.ncm || '',
      unit: p.unit,
      costPrice: p.costPrice,
      salePrice: p.salePrice,
      stockQty: p.stockQty,
      minStock: p.minStock,
      idealStock: p.idealStock,
      aisle: p.aisle || '',
      shelf: p.shelf || '',
      bin: p.bin || '',
      category: p.category || 'Materiais Elétricos',
      description: p.description || '',
      showInStore: p.showInStore !== false,
    });
    setShowProdForm(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const brand = brands.find((b) => b.id === prodForm.brandId);
    const supplier = suppliers.find((s) => s.id === prodForm.supplierId);
    const id = editingId || generateDocId('prod');
    const payload = {
      sku: prodForm.sku.trim() || `SKU-${Date.now().toString().slice(-5)}`,
      barcode: prodForm.barcode.trim(),
      name: prodForm.name.trim(),
      brandId: brand?.id || '',
      brandName: brand?.name || '',
      supplierId: supplier?.id || '',
      supplierName: supplier?.name || '',
      ncm: prodForm.ncm.trim(),
      unit: prodForm.unit.trim() || 'UN',
      costPrice: Math.max(0, Number(prodForm.costPrice) || 0),
      salePrice: Math.max(0, Number(prodForm.salePrice) || 0),
      stockQty: Math.max(0, Number(prodForm.stockQty) || 0),
      minStock: Math.max(0, Number(prodForm.minStock) || 0),
      idealStock: Math.max(0, Number(prodForm.idealStock) || 0),
      aisle: prodForm.aisle.trim(),
      shelf: prodForm.shelf.trim(),
      bin: prodForm.bin.trim(),
      category: prodForm.category || 'Materiais Elétricos',
      description: prodForm.description.trim(),
      showInStore: Boolean(prodForm.showInStore),
      active: true,
      updatedAt: erpServerTimestamp(),
    };

    try {
      if (editingId) {
        await erpUpdateDoc(erpDoc('products', id), payload);
        onToast('success', 'Produto e endereçamento atualizados.');
      } else {
        await erpSetDoc(erpDoc('products', id), {
          ...payload,
          createdAt: erpServerTimestamp(),
        });
        onToast('success', 'Produto cadastrado no estoque.');
      }
      setShowProdForm(false);
      resetProdForm();
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar produto.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `products/${id}`);
      }
    }
  };

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !brandName.trim()) return;
    const id = generateDocId('brand');
    try {
      await erpSetDoc(erpDoc('brands', id), {
        name: brandName.trim(),
        createdAt: erpServerTimestamp(),
      });
      setBrandName('');
      onToast('success', 'Marca cadastrada.');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar marca.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `brands/${id}`);
      }
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !supplierForm.name.trim()) return;
    const id = supplierForm.id || generateDocId('sup');
    const payload = {
      name: supplierForm.name.trim(),
      cnpj: supplierForm.cnpj.trim(),
      phone: supplierForm.phone.trim(),
      email: supplierForm.email.trim(),
      address: supplierForm.address.trim(),
      notes: supplierForm.notes.trim(),
      updatedAt: erpServerTimestamp(),
    };
    try {
      if (supplierForm.id) {
        await erpUpdateDoc(erpDoc('suppliers', id), payload);
        onToast('success', 'Fornecedor atualizado.');
      } else {
        await erpSetDoc(erpDoc('suppliers', id), {
          ...payload,
          createdAt: erpServerTimestamp(),
        });
        onToast('success', 'Fornecedor cadastrado.');
      }
      setSupplierForm({ id: '', name: '', cnpj: '', phone: '', email: '', address: '', notes: '' });
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar fornecedor.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `suppliers/${id}`);
      }
    }
  };

  const handleXmlFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setXmlLoading(true);
    try {
      const xmlContent = await file.text();
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/fiscal/parse-nfe-xml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ xmlContent }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        onToast('error', json.error || 'Falha ao ler XML.');
        return;
      }
      const mapped: XmlParsedResult = {
        ...json,
        items: (json.items as Array<Record<string, unknown>>).map((it) => {
          const cost = Number(it.unitCost || 0);
          return {
            code: String(it.code || ''),
            ean: String(it.ean || ''),
            name: String(it.name || ''),
            ncm: String(it.ncm || ''),
            unit: String(it.unit || 'UN'),
            qty: Number(it.qty || 1),
            unitCost: cost,
            totalCost: Number(it.totalCost || 0),
            salePrice: Number((cost * (1 + xmlDefaultMargin / 100)).toFixed(2)),
            brandId: '',
            aisle: '',
            shelf: '',
            bin: '',
            minStock: 3,
          };
        }),
      };
      setXmlData(mapped);
      onToast('success', `XML NF-e ${mapped.nfeNumber} lido com ${mapped.items.length} item(ns).`);
    } catch {
      onToast('error', 'Erro de comunicação ao interpretar XML.');
    } finally {
      setXmlLoading(false);
    }
  };

  const handleCommitXmlImport = async () => {
    if (!xmlData || !currentUserUid || !canManage) return;
    try {
      const batch = erpWriteBatch();

      const existingSup = suppliers.find(
        (s) =>
          (xmlData.supplier.cnpj && s.cnpj?.replace(/\D/g, '') === xmlData.supplier.cnpj.replace(/\D/g, '')) ||
          s.name.toLowerCase() === xmlData.supplier.name.toLowerCase()
      );
      const supplierId = existingSup?.id || generateDocId('sup');
      if (!existingSup) {
        batch.set(erpDoc('suppliers', supplierId), {
          name: xmlData.supplier.name,
          cnpj: xmlData.supplier.cnpj,
          phone: xmlData.supplier.phone,
          email: '',
          address: xmlData.supplier.address,
          notes: 'Cadastrado automaticamente via importação XML NF-e',
          createdAt: erpServerTimestamp(),
          updatedAt: erpServerTimestamp(),
        });
      }

      for (const item of xmlData.items) {
        const brand = brands.find((b) => b.id === item.brandId);
        const existingProd = products.find(
          (p) =>
            (item.ean && p.barcode === item.ean) ||
            (item.code && p.sku.toLowerCase() === item.code.toLowerCase()) ||
            p.name.toLowerCase() === item.name.toLowerCase()
        );

        if (existingProd) {
          batch.update(erpDoc('products', existingProd.id), {
            stockQty: existingProd.stockQty + item.qty,
            costPrice: item.unitCost || existingProd.costPrice,
            salePrice: item.salePrice || existingProd.salePrice,
            aisle: item.aisle || existingProd.aisle || '',
            shelf: item.shelf || existingProd.shelf || '',
            bin: item.bin || existingProd.bin || '',
            supplierId,
            supplierName: xmlData.supplier.name,
            updatedAt: erpServerTimestamp(),
          });
        } else {
          const prodId = generateDocId('prod');
          batch.set(erpDoc('products', prodId), {
            sku: item.code || `XML-${Date.now().toString().slice(-4)}`,
            barcode: item.ean || '',
            name: item.name,
            brandId: brand?.id || '',
            brandName: brand?.name || '',
            supplierId,
            supplierName: xmlData.supplier.name,
            ncm: item.ncm || '',
            unit: item.unit || 'UN',
            costPrice: item.unitCost,
            salePrice: item.salePrice,
            stockQty: item.qty,
            minStock: item.minStock || 3,
            idealStock: Math.max(item.qty, (item.minStock || 3) * 3),
            aisle: item.aisle,
            shelf: item.shelf,
            bin: item.bin,
            active: true,
            createdAt: erpServerTimestamp(),
            updatedAt: erpServerTimestamp(),
          });
        }
      }

      const importId = generateDocId('xml');
      batch.set(erpDoc('xml_imports', importId), {
        nfeKey: xmlData.nfeKey,
        nfeNumber: xmlData.nfeNumber,
        supplierId,
        supplierName: xmlData.supplier.name,
        supplierCnpj: xmlData.supplier.cnpj,
        totalValue: xmlData.totalValue,
        itemCount: xmlData.items.length,
        importedByUid: currentUserUid,
        importedByName: currentUserName || 'Operador',
        createdAt: erpServerTimestamp(),
      });

      await batch.commit();
      onToast('success', 'NF-e importada! Fornecedor, produtos e endereços atualizados no estoque.');
      setXmlData(null);
      setTab('produtos');
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao importar NF-e XML.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'xml_imports');
      }
    }
  };

  const handleSaveAudit = async () => {
    if (!canBalance || !currentUserUid || !products.length) return;
    setSavingAudit(true);
    try {
      const auditId = generateDocId('bal');
      let divergentCount = 0;
      let totalDivergenceValue = 0;
      const batch = erpWriteBatch();

      const itemsData = products.map((p) => {
        const counted = countedMap[p.id] !== undefined ? Number(countedMap[p.id]) : p.stockQty;
        const diff = counted - p.stockQty;
        if (diff !== 0) {
          divergentCount += 1;
          totalDivergenceValue += diff * p.costPrice;
          batch.update(erpDoc('products', p.id), {
            stockQty: Math.max(0, counted),
            updatedAt: erpServerTimestamp(),
          });
        }
        return {
          productId: p.id,
          productName: p.name,
          location: formatLocation(p.aisle, p.shelf, p.bin),
          systemQty: p.stockQty,
          countedQty: counted,
          diffQty: diff,
          costPrice: p.costPrice,
        };
      });

      batch.set(erpDoc('stock_audits', auditId), {
        title: auditTitle.trim() || 'Balanço de Estoque',
        responsibleUid: currentUserUid,
        responsibleName: currentUserName || 'Estoquista',
        itemsCount: itemsData.length,
        divergentCount,
        totalDivergenceValue: Number(totalDivergenceValue.toFixed(2)),
        summaryNotes: auditNotes.trim(),
        createdAt: erpServerTimestamp(),
      });

      for (const item of itemsData) {
        batch.set(erpDoc('stock_audits', auditId, 'items', generateDocId('item')), item);
      }

      await batch.commit();
      setCountedMap({});
      setAuditNotes('');
      onToast('success', `Balanço concluído! ${divergentCount} item(ns) ajustado(s).`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao salvar balanço.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'stock_audits');
      }
    } finally {
      setSavingAudit(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Navegação de Sub-módulos */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl">
          {[
            { id: 'produtos', label: 'Produtos & Endereços', icon: Package },
            { id: 'xml', label: 'Importar XML NF-e', icon: FileUp },
            { id: 'marcas', label: 'Marcas & Fornecedores', icon: Tag },
            { id: 'balanco', label: 'Balanço de Estoque', icon: ClipboardCheck },
            { id: 'compras', label: `Lista de Compra (${lowStockItems.length})`, icon: ShoppingCart },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-navy-900 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {tab === 'produtos' && canManage && (
          <button
            type="button"
            onClick={() => {
              resetProdForm();
              setShowProdForm(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Novo Produto
          </button>
        )}
      </div>

      {/* TAB 1: PRODUTOS & ENDEREÇAMENTO */}
      {tab === 'produtos' && (
        <div className="space-y-4">
          {showProdForm && canManage && (
            <form
              onSubmit={handleSaveProduct}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-navy-900">
                  {editingId ? 'Editar Produto e Endereçamento' : 'Cadastrar Novo Produto'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowProdForm(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Descrição do Produto *</label>
                  <input
                    required
                    value={prodForm.name}
                    onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                    placeholder="Ex: Disjuntor Bipolar 32A Curva C"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">SKU / Código *</label>
                  <input
                    required
                    value={prodForm.sku}
                    onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })}
                    placeholder="DISJ-32B"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Código de Barras (EAN)</label>
                  <input
                    value={prodForm.barcode}
                    onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Marca</label>
                  <select
                    value={prodForm.brandId}
                    onChange={(e) => setProdForm({ ...prodForm, brandId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">Sem marca</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Fornecedor</label>
                  <select
                    value={prodForm.supplierId}
                    onChange={(e) => setProdForm({ ...prodForm, supplierId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">Selecione</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NCM</label>
                  <input
                    value={prodForm.ncm}
                    onChange={(e) => setProdForm({ ...prodForm, ncm: e.target.value })}
                    placeholder="85362000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Unidade</label>
                  <input
                    value={prodForm.unit}
                    onChange={(e) => setProdForm({ ...prodForm, unit: e.target.value })}
                    placeholder="UN, M, CX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Custo (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={prodForm.costPrice}
                    onChange={(e) => setProdForm({ ...prodForm, costPrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Preço de Venda (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={prodForm.salePrice}
                    onChange={(e) => setProdForm({ ...prodForm, salePrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Qtd em Estoque</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={prodForm.stockQty}
                    onChange={(e) => setProdForm({ ...prodForm, stockQty: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Mínimo</label>
                    <input
                      type="number"
                      min="0"
                      value={prodForm.minStock}
                      onChange={(e) => setProdForm({ ...prodForm, minStock: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Ideal</label>
                    <input
                      type="number"
                      min="0"
                      value={prodForm.idealStock}
                      onChange={(e) => setProdForm({ ...prodForm, idealStock: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Bloco de Vitrine Online Fase Certa */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-navy-900">
                    Vitrine Online (Fase Certa)
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodForm.showInStore}
                      onChange={(e) => setProdForm({ ...prodForm, showInStore: e.target.checked })}
                      className="rounded border-slate-300 text-navy-900 focus:ring-navy-900"
                    />
                    Exibir na loja online para compra direta
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Nicho / Categoria</label>
                    <select
                      value={prodForm.category}
                      onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      {STORE_NICHES.map((niche) => (
                        <option key={niche} value={niche}>
                          {niche}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Descrição comercial curta (vitrine)</label>
                    <input
                      value={prodForm.description}
                      onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
                      placeholder="Ex: Interruptor inteligente Touch Zigbee/Wi-Fi bivolt com acabamento em vidro."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Bloco de Endereçamento Físico no Estoque */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
                  <MapPin className="w-4 h-4 text-gold-500" />
                  Endereçamento Físico no Estoque
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Rua / Corredor</label>
                    <input
                      value={prodForm.aisle}
                      onChange={(e) => setProdForm({ ...prodForm, aisle: e.target.value })}
                      placeholder="Ex: A1"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Prateleira / Nível</label>
                    <input
                      value={prodForm.shelf}
                      onChange={(e) => setProdForm({ ...prodForm, shelf: e.target.value })}
                      placeholder="Ex: P3"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Box / Gaveta</label>
                    <input
                      value={prodForm.bin}
                      onChange={(e) => setProdForm({ ...prodForm, bin: e.target.value })}
                      placeholder="Ex: G04"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold transition-colors"
                >
                  {editingId ? 'Salvar Alterações' : 'Salvar Produto'}
                </button>
              </div>
            </form>
          )}

          {/* Barra de Busca */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, SKU, marca ou corredor..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowLowOnly(!showLowOnly)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                showLowOnly
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {showLowOnly ? 'Mostrando apenas estoque baixo' : 'Filtrar estoque baixo'}
            </button>
          </div>

          {/* Tabela de Produtos */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-semibold">SKU / Produto</th>
                    <th className="py-3 px-4 font-semibold">Marca · Fornecedor</th>
                    <th className="py-3 px-4 font-semibold">Endereço Físico</th>
                    <th className="py-3 px-4 font-semibold text-right">Custo</th>
                    <th className="py-3 px-4 font-semibold text-right">Venda</th>
                    <th className="py-3 px-4 font-semibold text-right">Saldo</th>
                    <th className="py-3 px-4 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Nenhum produto encontrado. Cadastre manualmente ou importe uma NF-e via XML.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => {
                      const isLow = p.stockQty <= p.minStock;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-900">{p.name}</p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {p.sku}
                              {p.ncm ? ` · NCM ${p.ncm}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-slate-600">
                            {p.brandName || 'Sem marca'} · {p.supplierName || 'Sem fornecedor'}
                          </td>
                          <td className="py-3 px-4 font-mono text-navy-900 font-medium">
                            {formatLocation(p.aisle, p.shelf, p.bin)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {formatBRL(p.costPrice)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-navy-900">
                            {formatBRL(p.salePrice)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            <span className={isLow ? 'text-red-700 font-bold' : 'text-slate-900 font-semibold'}>
                              {p.stockQty} {p.unit}
                            </span>
                            {isLow && (
                              <span className="block text-[10px] text-red-600 font-sans">
                                Abaixo do mín. ({p.minStock})
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => openEditProduct(p)}
                                className="text-xs font-semibold text-navy-900 hover:underline"
                              >
                                Editar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: IMPORTAR XML NF-e */}
      {tab === 'xml' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-bold text-navy-900">Entrada de Nota Fiscal via XML</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Importe o arquivo .xml do fornecedor para cadastrar fornecedor, atualizar saldos e endereçar produtos nas prateleiras.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-600 flex items-center gap-2">
                Margem padrão (%):
                <input
                  type="number"
                  value={xmlDefaultMargin}
                  onChange={(e) => setXmlDefaultMargin(Number(e.target.value) || 0)}
                  className="w-16 px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </label>
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold cursor-pointer transition-colors">
                <FileUp className="w-4 h-4 text-gold-400" />
                {xmlLoading ? 'Lendo XML...' : 'Selecionar XML NF-e'}
                <input
                  type="file"
                  accept=".xml,text/xml,application/xml"
                  onChange={handleXmlFileChange}
                  className="hidden"
                  disabled={!canManage || xmlLoading}
                />
              </label>
            </div>
          </div>

          {!xmlData ? (
            <div className="py-12 text-center border-2 border-dashed border-slate-200 rounded-xl space-y-2">
              <FileUp className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                Selecione o arquivo XML da NF-e de compra para conferir e dar entrada.
              </p>
              <p className="text-xs text-slate-500">
                O fornecedor e os produtos são extraídos automaticamente do XML padrão SEFAZ.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500">NF-e / Chave</span>
                  <p className="font-bold text-navy-900">NF {xmlData.nfeNumber}</p>
                  <p className="font-mono text-[11px] text-slate-600 break-all">{xmlData.nfeKey}</p>
                </div>
                <div>
                  <span className="text-slate-500">Fornecedor Extraído</span>
                  <p className="font-bold text-slate-900">{xmlData.supplier.name}</p>
                  <p className="font-mono text-slate-600">{xmlData.supplier.cnpj}</p>
                </div>
                <div className="md:text-right">
                  <span className="text-slate-500">Total da Nota</span>
                  <p className="text-lg font-mono font-bold text-navy-900 tabular-nums">
                    {formatBRL(xmlData.totalValue)}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-navy-900 text-white">
                      <th className="py-2.5 px-3">Produto</th>
                      <th className="py-2.5 px-3">Marca</th>
                      <th className="py-2.5 px-3 text-right">Qtd</th>
                      <th className="py-2.5 px-3 text-right">Custo Un.</th>
                      <th className="py-2.5 px-3 text-right">Preço Venda</th>
                      <th className="py-2.5 px-3">Rua</th>
                      <th className="py-2.5 px-3">Prat.</th>
                      <th className="py-2.5 px-3">Box</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {xmlData.items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3">
                          <p className="font-semibold text-slate-900">{item.name}</p>
                          <p className="font-mono text-[10px] text-slate-500">
                            Cód {item.code} · NCM {item.ncm || '—'}
                          </p>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            value={item.brandId}
                            onChange={(e) => {
                              const copy = [...xmlData.items];
                              copy[idx] = { ...item, brandId: e.target.value };
                              setXmlData({ ...xmlData, items: copy });
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-xs"
                          >
                            <option value="">Sem marca</option>
                            {brands.map((b) => (
                              <option key={b.id} value={b.id}>{b.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {item.qty} {item.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatBRL(item.unitCost)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            step="0.01"
                            value={item.salePrice}
                            onChange={(e) => {
                              const copy = [...xmlData.items];
                              copy[idx] = { ...item, salePrice: Number(e.target.value) };
                              setXmlData({ ...xmlData, items: copy });
                            }}
                            className="w-24 px-2 py-1 rounded border border-slate-300 text-right font-mono"
                          />
                        </td>
                        <td className="py-2.5 px-2">
                          <input
                            value={item.aisle}
                            onChange={(e) => {
                              const copy = [...xmlData.items];
                              copy[idx] = { ...item, aisle: e.target.value };
                              setXmlData({ ...xmlData, items: copy });
                            }}
                            placeholder="A1"
                            className="w-14 px-2 py-1 rounded border border-slate-300 text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-2">
                          <input
                            value={item.shelf}
                            onChange={(e) => {
                              const copy = [...xmlData.items];
                              copy[idx] = { ...item, shelf: e.target.value };
                              setXmlData({ ...xmlData, items: copy });
                            }}
                            placeholder="P2"
                            className="w-14 px-2 py-1 rounded border border-slate-300 text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-2">
                          <input
                            value={item.bin}
                            onChange={(e) => {
                              const copy = [...xmlData.items];
                              copy[idx] = { ...item, bin: e.target.value };
                              setXmlData({ ...xmlData, items: copy });
                            }}
                            placeholder="B01"
                            className="w-14 px-2 py-1 rounded border border-slate-300 text-xs"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setXmlData(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  onClick={handleCommitXmlImport}
                  className="px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold"
                >
                  Confirmar Entrada no Estoque
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MARCAS & FORNECEDORES */}
      {tab === 'marcas' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Marcas */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
              <Tag className="w-4 h-4 text-gold-500" />
              Marcas de Produtos
            </h3>
            {canManage && (
              <form onSubmit={handleSaveBrand} className="flex gap-2">
                <input
                  required
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="Ex: Intelbras, Weg, Schneider..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg bg-navy-900 text-white text-xs font-bold"
                >
                  Adicionar
                </button>
              </form>
            )}
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {brands.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Nenhuma marca cadastrada.</p>
              ) : (
                brands.map((b) => (
                  <div key={b.id} className="py-2.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{b.name}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Fornecedores */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-gold-500" />
              Fornecedores
            </h3>
            {canManage && (
              <form onSubmit={handleSaveSupplier} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs border-b border-slate-100 pb-4">
                <input
                  required
                  value={supplierForm.name}
                  onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })}
                  placeholder="Razão Social / Nome *"
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300"
                />
                <input
                  value={supplierForm.cnpj}
                  onChange={(e) => setSupplierForm({ ...supplierForm, cnpj: e.target.value })}
                  placeholder="CNPJ"
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  value={supplierForm.phone}
                  onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                  placeholder="Telefone"
                  className="px-3 py-2 rounded-lg border border-slate-300"
                />
                <input
                  value={supplierForm.email}
                  onChange={(e) => setSupplierForm({ ...supplierForm, email: e.target.value })}
                  placeholder="E-mail"
                  className="px-3 py-2 rounded-lg border border-slate-300"
                />
                <input
                  value={supplierForm.address}
                  onChange={(e) => setSupplierForm({ ...supplierForm, address: e.target.value })}
                  placeholder="Endereço / Cidade"
                  className="px-3 py-2 rounded-lg border border-slate-300"
                />
                <div className="sm:col-span-3 flex justify-end gap-2">
                  {supplierForm.id && (
                    <button
                      type="button"
                      onClick={() => setSupplierForm({ id: '', name: '', cnpj: '', phone: '', email: '', address: '', notes: '' })}
                      className="px-3 py-2 text-slate-500"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold"
                  >
                    {supplierForm.id ? 'Atualizar Fornecedor' : 'Cadastrar Fornecedor'}
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3">Fornecedor</th>
                    <th className="py-2.5 px-3">CNPJ</th>
                    <th className="py-2.5 px-3">Contato</th>
                    <th className="py-2.5 px-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{s.name}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{s.cnpj || '—'}</td>
                      <td className="py-2.5 px-3 text-slate-600">{[s.phone, s.email].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="py-2.5 px-3 text-right">
                        {canManage && (
                          <button
                            type="button"
                            onClick={() =>
                              setSupplierForm({
                                id: s.id,
                                name: s.name,
                                cnpj: s.cnpj || '',
                                phone: s.phone || '',
                                email: s.email || '',
                                address: s.address || '',
                                notes: s.notes || '',
                              })
                            }
                            className="text-navy-900 font-semibold hover:underline"
                          >
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: BALANÇO DE ESTOQUE */}
      {tab === 'balanco' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-navy-900">Balanço Físico de Estoque</h3>
                <p className="text-xs text-slate-500">
                  Informe a quantidade contada nas prateleiras para ajustar o sistema e registrar divergências.
                </p>
              </div>
              {canBalance && (
                <button
                  type="button"
                  disabled={savingAudit || !products.length}
                  onClick={handleSaveAudit}
                  className="px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold disabled:opacity-60"
                >
                  {savingAudit ? 'Salvando Balanço...' : 'Finalizar e Aplicar Balanço'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <input
                value={auditTitle}
                onChange={(e) => setAuditTitle(e.target.value)}
                placeholder="Título do balanço"
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
              <input
                value={auditNotes}
                onChange={(e) => setAuditNotes(e.target.value)}
                placeholder="Observações da contagem (opcional)"
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy-900 text-white">
                    <th className="py-2.5 px-3">Endereço</th>
                    <th className="py-2.5 px-3">Produto</th>
                    <th className="py-2.5 px-3 text-right">Saldo Sistema</th>
                    <th className="py-2.5 px-3 text-right">Qtd Contada</th>
                    <th className="py-2.5 px-3 text-right">Divergência</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((p) => {
                    const counted = countedMap[p.id] !== undefined ? countedMap[p.id] : p.stockQty;
                    const diff = counted - p.stockQty;
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 px-3 font-mono text-navy-900">
                          {formatLocation(p.aisle, p.shelf, p.bin)}
                        </td>
                        <td className="py-2.5 px-3 font-medium">{p.name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{p.stockQty}</td>
                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            min="0"
                            disabled={!canBalance}
                            value={counted}
                            onChange={(e) =>
                              setCountedMap({ ...countedMap, [p.id]: Number(e.target.value) })
                            }
                            className="w-20 px-2 py-1 rounded border border-slate-300 text-right font-mono"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                          <span className={diff === 0 ? 'text-slate-400' : diff > 0 ? 'text-emerald-700' : 'text-red-700'}>
                            {diff > 0 ? `+${diff}` : diff}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {audits.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h4 className="text-sm font-bold text-navy-900 mb-3">Balanços Registrados</h4>
              <div className="divide-y divide-slate-100 text-xs">
                {audits.map((a) => (
                  <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">{a.title}</p>
                      <p className="text-slate-500">
                        Responsável: {a.responsibleName} · {a.itemsCount} itens · {a.divergentCount} divergências
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-navy-900 tabular-nums">
                      Impacto: {formatBRL(a.totalDivergenceValue)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: LISTA DE COMPRA & ESTOQUE MÍNIMO */}
      {tab === 'compras' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-navy-900">Produtos Próximos de Acabar &amp; Lista de Compra</h3>
              <p className="text-xs text-slate-500">
                Itens com estoque atual igual ou abaixo do mínimo configurado.
              </p>
            </div>
            <button
              type="button"
              disabled={!lowStockItems.length}
              onClick={() => onPrint({ kind: 'shopping_list', items: lowStockItems })}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-navy-900 text-white text-xs font-bold disabled:opacity-50"
            >
              <Printer className="w-4 h-4 text-gold-400" />
              Imprimir / PDF Lista de Compra
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3">Produto</th>
                  <th className="py-2.5 px-3">Fornecedor</th>
                  <th className="py-2.5 px-3 text-right">Saldo Atual</th>
                  <th className="py-2.5 px-3 text-right">Mínimo</th>
                  <th className="py-2.5 px-3 text-right">Ideal</th>
                  <th className="py-2.5 px-3 text-right">Sugestão Compra</th>
                  <th className="py-2.5 px-3 text-right">Custo Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lowStockItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Nenhum produto abaixo do estoque mínimo no momento.
                    </td>
                  </tr>
                ) : (
                  lowStockItems.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{item.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{item.supplierName || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-red-700 tabular-nums">{item.stockQty}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{item.minStock}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{item.idealStock}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-navy-900 tabular-nums">
                        {item.suggestedBuy} {item.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatBRL(item.suggestedBuy * item.costPrice)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
