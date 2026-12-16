import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  ImagePlus,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  OperationType,
  erpDoc,
  erpServerTimestamp,
  erpWriteBatch,
  getApiAuthHeaders,
  handleDbError as handleFirestoreError,
  isOperatorSession,
} from '../lib/erpDb';
import {
  compressImageFile,
  formatBRL,
  generateDocId,
  todayIsoDate,
} from '../lib/format';
import { Brand, Product, Supplier } from '../types/erp';

type EntrySourceMode = 'foto' | 'pdf' | 'xml';
type ItemMatchMode = 'link' | 'create' | 'skip';

export interface ParsedInvoiceEntryItem {
  localId: string;
  code: string;
  ean: string;
  name: string;
  ncm: string;
  unit: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  salePrice: number;
  salePriceCustomized: boolean;
  matchMode: ItemMatchMode;
  matchedProductId: string;
  autoMatchedHint: string;
  brandId: string;
  aisle: string;
  shelf: string;
  bin: string;
  minStock: number;
}

export interface ParsedInvoiceEntryData {
  sourceType: EntrySourceMode;
  nfeKey: string;
  nfeNumber: string;
  issueDate: string;
  supplier: {
    cnpj: string;
    name: string;
    tradeName: string;
    phone: string;
    address: string;
  };
  items: ParsedInvoiceEntryItem[];
  totalValue: number;
}

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBestProductMatch(
  item: { code: string; ean: string; name: string },
  products: Product[]
): { product: Product | null; hint: string } {
  const cleanEan = (item.ean || '').replace(/\D/g, '');
  if (cleanEan.length >= 8) {
    const byEan = products.find((p) => (p.barcode || '').replace(/\D/g, '') === cleanEan);
    if (byEan) return { product: byEan, hint: 'EAN exato' };
  }

  const cleanCode = (item.code || '').trim().toLowerCase();
  if (cleanCode && cleanCode.length >= 2) {
    const bySku = products.find((p) => (p.sku || '').trim().toLowerCase() === cleanCode);
    if (bySku) return { product: bySku, hint: 'SKU exato' };
  }

  const targetName = normalizeToken(item.name || '');
  if (!targetName) return { product: null, hint: '' };

  const exactName = products.find((p) => normalizeToken(p.name) === targetName);
  if (exactName) return { product: exactName, hint: 'Nome idêntico' };

  const targetWords = targetName.split(' ').filter((w) => w.length >= 3);
  if (targetWords.length >= 2) {
    let bestProd: Product | null = null;
    let bestScore = 0;
    for (const p of products) {
      const pWords = new Set(normalizeToken(p.name).split(' ').filter((w) => w.length >= 3));
      if (pWords.size === 0) continue;
      let shared = 0;
      for (const w of targetWords) {
        if (pWords.has(w)) shared += 1;
      }
      const ratio = shared / Math.max(targetWords.length, pWords.size);
      if (shared >= 2 && ratio >= 0.55 && ratio > bestScore) {
        bestScore = ratio;
        bestProd = p;
      }
    }
    if (bestProd) return { product: bestProd, hint: 'Nome semelhante' };
  }

  return { product: null, hint: '' };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

export function InvoiceEntryPanel({
  products,
  brands,
  suppliers,
  canManage,
  onToast,
  onCompleted,
}: {
  products: Product[];
  brands: Brand[];
  suppliers: Supplier[];
  canManage: boolean;
  onToast: (type: 'success' | 'error', text: string) => void;
  onCompleted: () => void;
}) {
  const { currentUserUid, currentUserName, storeSettings, hasPermission } = useAuth();
  const canPostFinancial =
    hasPermission('canAccessFinancial') ||
    hasPermission('canAccessCashier') ||
    hasPermission('canReconcileCashier');

  const [sourceMode, setSourceMode] = useState<EntrySourceMode>('foto');
  const [defaultMargin, setDefaultMargin] = useState(45);
  const [invoiceData, setInvoiceData] = useState<ParsedInvoiceEntryData | null>(null);
  const [loadingParse, setLoadingParse] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [parseError, setParseError] = useState('');

  // Prévia de foto ou PDF
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewMime, setPreviewMime] = useState('');
  const [previewFileName, setPreviewFileName] = useState('');
  const [showPreviewPane, setShowPreviewPane] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  // Câmera ao vivo no app
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Lançamento financeiro opcional
  const [postToFinancial, setPostToFinancial] = useState(canPostFinancial);
  const [financialDate, setFinancialDate] = useState(todayIsoDate());
  const [financialMethod, setFinancialMethod] = useState('Boleto Bancário');
  const [financialCategory, setFinancialCategory] = useState('Compra de Mercadorias (NF-e)');

  const expenseCategories = useMemo(() => {
    const base = ['Compra de Mercadorias (NF-e)', ...(storeSettings.expenseCategories || [])];
    return Array.from(new Set(base.filter(Boolean)));
  }, [storeSettings.expenseCategories]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const clearPreview = () => {
    if (previewUrl && previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl('');
    setPreviewMime('');
    setPreviewFileName('');
  };

  const resetEntry = () => {
    stopCamera();
    clearPreview();
    setInvoiceData(null);
    setParseError('');
  };

  const buildReviewItems = (
    rawItems: Array<Record<string, unknown>>,
    marginPct: number
  ): ParsedInvoiceEntryItem[] => {
    return rawItems.map((it, idx) => {
      const code = String(it.code || `ITEM-${idx + 1}`).trim();
      const ean = String(it.ean || '').trim();
      const name = String(it.name || '').trim();
      const ncm = String(it.ncm || '').trim();
      const unit = String(it.unit || 'UN').trim() || 'UN';
      const qty = Math.max(0.01, Number(it.qty) || 1);
      const unitCost = Math.max(0, Number(it.unitCost) || 0);
      const totalCost = Math.max(0, Number(it.totalCost) || Number((qty * unitCost).toFixed(2)));
      const { product, hint } = findBestProductMatch({ code, ean, name }, products);
      const computedSale = Number((unitCost * (1 + marginPct / 100)).toFixed(2));

      return {
        localId: `row_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        code,
        ean,
        name,
        ncm: ncm || product?.ncm || '',
        unit,
        qty,
        unitCost,
        totalCost,
        salePrice: product?.salePrice && product.salePrice > 0 ? product.salePrice : computedSale,
        salePriceCustomized: Boolean(product?.salePrice && product.salePrice > 0),
        matchMode: product ? 'link' : 'create',
        matchedProductId: product?.id || '',
        autoMatchedHint: hint,
        brandId: product?.brandId || '',
        aisle: product?.aisle || '',
        shelf: product?.shelf || '',
        bin: product?.bin || '',
        minStock: product?.minStock || 3,
      };
    });
  };

  const handleMarginChange = (nextMargin: number) => {
    setDefaultMargin(nextMargin);
    if (!invoiceData) return;
    setInvoiceData({
      ...invoiceData,
      items: invoiceData.items.map((it) =>
        it.salePriceCustomized
          ? it
          : {
              ...it,
              salePrice: Number((it.unitCost * (1 + nextMargin / 100)).toFixed(2)),
            }
      ),
    });
  };

  const processMediaPayload = async (
    fileDataUrl: string,
    mimeType: string,
    fileName: string,
    kind: 'foto' | 'pdf',
    localPreviewUrl: string
  ) => {
    setLoadingParse(true);
    setParseError('');
    setInvoiceData(null);
    setPreviewUrl(localPreviewUrl);
    setPreviewMime(mimeType);
    setPreviewFileName(fileName);
    setShowPreviewPane(true);

    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/fiscal/parse-invoice-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ fileDataUrl, mimeType, fileName }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        const msg = json.error || 'Não foi possível ler os dados desta nota fiscal.';
        setParseError(msg);
        onToast('error', msg);
        return;
      }

      const items = buildReviewItems(
        Array.isArray(json.items) ? json.items : [],
        defaultMargin
      );
      const issueDate =
        typeof json.issueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(json.issueDate)
          ? json.issueDate
          : todayIsoDate();

      setFinancialDate(issueDate);
      setInvoiceData({
        sourceType: kind,
        nfeKey: String(json.nfeKey || ''),
        nfeNumber: String(json.nfeNumber || 'S/N'),
        issueDate,
        supplier: {
          cnpj: String(json.supplier?.cnpj || ''),
          name: String(json.supplier?.name || 'Fornecedor da Nota'),
          tradeName: String(json.supplier?.tradeName || json.supplier?.name || ''),
          phone: String(json.supplier?.phone || ''),
          address: String(json.supplier?.address || ''),
        },
        items,
        totalValue: Number(json.totalValue || 0),
      });

      const linkedCount = items.filter((i) => i.matchMode === 'link').length;
      onToast(
        'success',
        `Nota ${json.nfeNumber || ''} lida com ${items.length} item(ns) (${linkedCount} vinculado(s) ao estoque).`
      );
    } catch {
      const msg = 'Erro de conexão ao analisar a nota fiscal. Tente novamente.';
      setParseError(msg);
      onToast('error', msg);
    } finally {
      setLoadingParse(false);
    }
  };

  const startLiveCamera = async () => {
    setCameraError('');
    setParseError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Câmera ao vivo indisponível neste navegador. Utilize o botão de enviar imagem ou câmera nativa abaixo.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setCameraError(
        'Permissão da câmera negada ou câmera ocupada. Você pode tirar ou enviar uma foto pelo seletor de arquivo.'
      );
    }
  };

  const captureFromCameraAndRead = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      onToast('error', 'Aguarde a imagem da câmera carregar antes de capturar.');
      return;
    }
    const maxW = 1600;
    const scale = Math.min(1, maxW / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    stopCamera();
    await processMediaPayload(
      dataUrl,
      'image/jpeg',
      `nota-camera-${Date.now()}.jpg`,
      'foto',
      dataUrl
    );
  };

  const handleSelectedFile = async (file: File | undefined | null) => {
    if (!file || !canManage) return;
    setParseError('');
    stopCamera();

    const lowerName = file.name.toLowerCase();
    const isXml =
      lowerName.endsWith('.xml') || file.type === 'text/xml' || file.type === 'application/xml';
    const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
    const isImage = file.type.startsWith('image/');

    if (isXml) {
      setSourceMode('xml');
      setLoadingParse(true);
      clearPreview();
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
          const msg = json.error || 'Falha ao ler XML.';
          setParseError(msg);
          onToast('error', msg);
          return;
        }
        const items = buildReviewItems(
          Array.isArray(json.items) ? json.items : [],
          defaultMargin
        );
        setInvoiceData({
          sourceType: 'xml',
          nfeKey: String(json.nfeKey || ''),
          nfeNumber: String(json.nfeNumber || 'S/N'),
          issueDate: todayIsoDate(),
          supplier: {
            cnpj: String(json.supplier?.cnpj || ''),
            name: String(json.supplier?.name || 'Fornecedor XML'),
            tradeName: String(json.supplier?.tradeName || json.supplier?.name || ''),
            phone: String(json.supplier?.phone || ''),
            address: String(json.supplier?.address || ''),
          },
          items,
          totalValue: Number(json.totalValue || 0),
        });
        onToast('success', `XML NF-e ${json.nfeNumber} lido com ${items.length} item(ns).`);
      } catch {
        const msg = 'Erro de comunicação ao interpretar XML.';
        setParseError(msg);
        onToast('error', msg);
      } finally {
        setLoadingParse(false);
      }
      return;
    }

    if (isPdf) {
      if (file.size > 9 * 1024 * 1024) {
        onToast('error', 'O PDF excede o limite de 9 MB.');
        return;
      }
      setSourceMode('pdf');
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const blobUrl = URL.createObjectURL(file);
        await processMediaPayload(dataUrl, 'application/pdf', file.name, 'pdf', blobUrl);
      } catch {
        onToast('error', 'Não foi possível ler o arquivo PDF selecionado.');
      }
      return;
    }

    if (isImage) {
      setSourceMode('foto');
      try {
        const compressedDataUrl = await compressImageFile(file, 1600, 0.86);
        await processMediaPayload(
          compressedDataUrl,
          file.type === 'image/png' ? 'image/png' : 'image/jpeg',
          file.name,
          'foto',
          compressedDataUrl
        );
      } catch {
        onToast('error', 'Não foi possível processar a imagem selecionada.');
      }
      return;
    }

    onToast('error', 'Arquivo não suportado. Envie uma foto (JPG/PNG/WebP), PDF ou XML NF-e.');
  };

  const matchedSupplier = useMemo(() => {
    if (!invoiceData) return null;
    const cleanCnpj = (invoiceData.supplier.cnpj || '').replace(/\D/g, '');
    const supName = (invoiceData.supplier.name || '').trim().toLowerCase();
    return (
      suppliers.find(
        (s) =>
          (cleanCnpj && (s.cnpj || '').replace(/\D/g, '') === cleanCnpj) ||
          (supName && s.name.trim().toLowerCase() === supName)
      ) || null
    );
  }, [invoiceData, suppliers]);

  const itemSummary = useMemo(() => {
    if (!invoiceData) return { linked: 0, created: 0, skipped: 0, totalItemsValue: 0 };
    let linked = 0;
    let created = 0;
    let skipped = 0;
    let totalItemsValue = 0;
    for (const item of invoiceData.items) {
      if (item.matchMode === 'skip') {
        skipped += 1;
        continue;
      }
      if (item.matchMode === 'link' && item.matchedProductId) linked += 1;
      else created += 1;
      totalItemsValue += item.qty * item.unitCost;
    }
    return { linked, created, skipped, totalItemsValue };
  }, [invoiceData]);

  const updateItemRow = (localId: string, patch: Partial<ParsedInvoiceEntryItem>) => {
    if (!invoiceData) return;
    setInvoiceData({
      ...invoiceData,
      items: invoiceData.items.map((row) => (row.localId === localId ? { ...row, ...patch } : row)),
    });
  };

  const handleSelectMatchedProduct = (localId: string, productId: string) => {
    if (!invoiceData) return;
    if (!productId) {
      updateItemRow(localId, {
        matchMode: 'create',
        matchedProductId: '',
        autoMatchedHint: '',
      });
      return;
    }
    const found = products.find((p) => p.id === productId);
    if (!found) return;
    updateItemRow(localId, {
      matchMode: 'link',
      matchedProductId: found.id,
      autoMatchedHint: 'Vínculo manual',
      brandId: found.brandId || '',
      ncm: found.ncm || '',
      aisle: found.aisle || '',
      shelf: found.shelf || '',
      bin: found.bin || '',
      ...(found.salePrice > 0 ? { salePrice: found.salePrice, salePriceCustomized: true } : {}),
    });
  };

  const handleAddManualRow = () => {
    if (!invoiceData) return;
    const newRow: ParsedInvoiceEntryItem = {
      localId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: `NF-${invoiceData.items.length + 1}`,
      ean: '',
      name: '',
      ncm: '',
      unit: 'UN',
      qty: 1,
      unitCost: 0,
      totalCost: 0,
      salePrice: 0,
      salePriceCustomized: false,
      matchMode: 'create',
      matchedProductId: '',
      autoMatchedHint: '',
      brandId: '',
      aisle: '',
      shelf: '',
      bin: '',
      minStock: 3,
    };
    setInvoiceData({ ...invoiceData, items: [...invoiceData.items, newRow] });
  };

  const handleCommitEntry = async () => {
    if (!invoiceData || !currentUserUid || !canManage || committing) return;
    const activeItems = invoiceData.items.filter(
      (i) => i.matchMode !== 'skip' && i.name.trim().length > 0 && i.qty > 0
    );

    if (!activeItems.length && !(postToFinancial && canPostFinancial && invoiceData.totalValue > 0)) {
      onToast('error', 'Mantenha ao menos um item válido ou selecione o lançamento financeiro.');
      return;
    }

    for (const it of activeItems) {
      if (it.matchMode === 'link' && !it.matchedProductId) {
        onToast('error', `Selecione o produto existente para vincular "${it.name}" ou mude para Criar novo.`);
        return;
      }
    }

    setCommitting(true);
    try {
      const batch = erpWriteBatch();
      const supName = invoiceData.supplier.name.trim() || 'Fornecedor da Nota';
      const supplierId = matchedSupplier?.id || generateDocId('sup');

      if (!matchedSupplier) {
        batch.set(erpDoc('suppliers', supplierId), {
          name: supName,
          cnpj: invoiceData.supplier.cnpj.trim(),
          phone: invoiceData.supplier.phone.trim(),
          email: '',
          address: invoiceData.supplier.address.trim(),
          notes: `Cadastrado automaticamente via entrada por ${invoiceData.sourceType.toUpperCase()}`,
          createdAt: erpServerTimestamp(),
          updatedAt: erpServerTimestamp(),
        });
      }

      let matchedCount = 0;
      let createdCount = 0;

      for (const item of activeItems) {
        const brand = brands.find((b) => b.id === item.brandId);
        const existingProd =
          item.matchMode === 'link'
            ? products.find((p) => p.id === item.matchedProductId)
            : undefined;

        if (existingProd) {
          matchedCount += 1;
          batch.update(erpDoc('products', existingProd.id), {
            stockQty: Number((existingProd.stockQty + item.qty).toFixed(3)),
            costPrice: item.unitCost > 0 ? item.unitCost : existingProd.costPrice,
            salePrice: item.salePrice > 0 ? item.salePrice : existingProd.salePrice,
            ncm: item.ncm || existingProd.ncm || '',
            aisle: item.aisle || existingProd.aisle || '',
            shelf: item.shelf || existingProd.shelf || '',
            bin: item.bin || existingProd.bin || '',
            brandId: brand?.id || existingProd.brandId || '',
            brandName: brand?.name || existingProd.brandName || '',
            supplierId,
            supplierName: supName,
            updatedAt: erpServerTimestamp(),
          });
        } else {
          createdCount += 1;
          const prodId = generateDocId('prod');
          batch.set(erpDoc('products', prodId), {
            sku: item.code.trim() || `NF-${Date.now().toString().slice(-4)}`,
            barcode: item.ean.trim(),
            name: item.name.trim(),
            category: 'Materiais Elétricos',
            showInStore: true,
            brandId: brand?.id || '',
            brandName: brand?.name || '',
            supplierId,
            supplierName: supName,
            ncm: item.ncm.trim(),
            unit: item.unit.trim() || 'UN',
            costPrice: item.unitCost,
            salePrice: item.salePrice,
            stockQty: item.qty,
            minStock: item.minStock || 3,
            idealStock: Math.max(item.qty, (item.minStock || 3) * 3),
            aisle: item.aisle.trim(),
            shelf: item.shelf.trim(),
            bin: item.bin.trim(),
            active: true,
            createdAt: erpServerTimestamp(),
            updatedAt: erpServerTimestamp(),
          });
        }
      }

      const importId = generateDocId('xml');
      const finalTotal =
        invoiceData.totalValue > 0
          ? invoiceData.totalValue
          : Number(itemSummary.totalItemsValue.toFixed(2));

      let financialMovementId = '';
      if (postToFinancial && canPostFinancial && finalTotal > 0) {
        financialMovementId = generateDocId('mov');
        batch.set(erpDoc('cash_movements', financialMovementId), {
          type: 'saida',
          category: financialCategory || 'Compra de Mercadorias (NF-e)',
          description: `Entrada NF ${invoiceData.nfeNumber || 'S/N'} · ${supName}`,
          amount: Number(finalTotal.toFixed(2)),
          paymentMethod: financialMethod,
          referenceId: importId,
          sessionDate: financialDate || todayIsoDate(),
          createdByUid: currentUserUid,
          createdByName: currentUserName || 'Operador',
          createdAt: erpServerTimestamp(),
        });
      }

      batch.set(erpDoc('xml_imports', importId), {
        sourceType: invoiceData.sourceType,
        nfeKey: invoiceData.nfeKey,
        nfeNumber: invoiceData.nfeNumber,
        issueDate: invoiceData.issueDate,
        supplierId,
        supplierName: supName,
        supplierCnpj: invoiceData.supplier.cnpj,
        totalValue: finalTotal,
        itemCount: activeItems.length,
        matchedCount,
        createdCount,
        financialPosted: Boolean(financialMovementId),
        financialMovementId,
        importedByUid: currentUserUid,
        importedByName: currentUserName || 'Operador',
        createdAt: erpServerTimestamp(),
      });

      await batch.commit();
      onToast(
        'success',
        `Entrada concluída (${matchedCount} atualizado(s), ${createdCount} novo(s))${
          financialMovementId ? ' e lançada no Financeiro.' : '.'
        }`
      );
      resetEntry();
      onCompleted();
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao gravar entrada da nota fiscal.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'xml_imports');
      }
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      {/* Cabeçalho e Seletor de Modo */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-bold text-navy-900">
            Entrada de Nota Fiscal (Foto, PDF ou XML)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Tire foto pela câmera, envie um PDF ou XML do fornecedor para dar entrada no estoque e lançar no Financeiro.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {[
              { id: 'foto' as const, label: 'Foto / Câmera', icon: Camera },
              { id: 'pdf' as const, label: 'Arquivo PDF', icon: FileText },
              { id: 'xml' as const, label: 'XML NF-e', icon: FileUp },
            ].map((m) => {
              const Icon = m.icon;
              const active = sourceMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (m.id !== 'foto') stopCamera();
                    setSourceMode(m.id);
                    setParseError('');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-navy-900 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? 'text-gold-400' : 'text-slate-500'}`} />
                  {m.label}
                </button>
              );
            })}
          </div>

          <label className="text-xs text-slate-600 flex items-center gap-2 whitespace-nowrap">
            Margem padrão (%):
            <input
              type="number"
              value={defaultMargin}
              onChange={(e) => handleMarginChange(Number(e.target.value) || 0)}
              className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-xs"
            />
          </label>
        </div>
      </div>

      {/* Área de Captura / Upload (quando não está revisando ou quando câmera está ativa) */}
      {!invoiceData && !loadingParse && (
        <div className="space-y-4">
          {sourceMode === 'foto' && (
            <div className="space-y-4">
              {cameraActive ? (
                <div className="border border-slate-200 rounded-xl p-4 bg-slate-950 text-white space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-white">Câmera ao Vivo</p>
                      <p className="text-xs text-slate-300">
                        Enquadre toda a nota fiscal com boa iluminação e clique em capturar.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      Fechar Câmera
                    </button>
                  </div>

                  <div className="relative rounded-lg overflow-hidden bg-black aspect-[4/3] max-h-[420px] mx-auto border border-slate-700">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-contain"
                    />
                  </div>

                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={captureFromCameraAndRead}
                      disabled={!canManage}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold transition-colors whitespace-nowrap"
                    >
                      <Camera className="w-4 h-4" />
                      Capturar Foto e Ler Nota
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0];
                    void handleSelectedFile(file);
                  }}
                  className={`grid grid-cols-1 md:grid-cols-2 gap-4 p-6 border-2 border-dashed rounded-xl transition-colors ${
                    dragActive ? 'border-navy-900 bg-slate-50' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col items-start justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="space-y-1.5">
                      <div className="w-10 h-10 rounded-lg bg-navy-900 text-gold-400 flex items-center justify-center">
                        <Camera className="w-5 h-5" />
                      </div>
                      <h4 className="text-sm font-bold text-navy-900">
                        Tirar Foto pela Câmera
                      </h4>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Abre a câmera ao vivo no aplicativo (preferindo a câmera traseira no celular) para fotografar a DANFE ou cupom.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={startLiveCamera}
                        disabled={!canManage}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <Camera className="w-4 h-4 text-gold-400" />
                        Abrir Câmera ao Vivo
                      </button>
                      <label className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap">
                        <Camera className="w-3.5 h-3.5" />
                        Câmera do Celular
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            void handleSelectedFile(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="hidden"
                          disabled={!canManage}
                        />
                      </label>
                    </div>
                  </div>

                  <label className="flex flex-col items-start justify-between gap-4 p-4 rounded-xl bg-white border border-slate-200 hover:border-navy-900/40 cursor-pointer transition-colors">
                    <div className="space-y-1.5">
                      <div className="w-10 h-10 rounded-lg bg-slate-100 text-navy-900 flex items-center justify-center">
                        <ImagePlus className="w-5 h-5" />
                      </div>
                      <h4 className="text-sm font-bold text-navy-900">
                        Enviar Foto Salva (JPG, PNG, WebP)
                      </h4>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Selecione ou arraste uma foto da galeria, WhatsApp ou scanner para extrair fornecedor e itens automaticamente.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold transition-colors whitespace-nowrap">
                      <Upload className="w-4 h-4" />
                      Selecionar Imagem da Nota
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        void handleSelectedFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      className="hidden"
                      disabled={!canManage}
                    />
                  </label>
                </div>
              )}

              {cameraError && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  {cameraError}
                </div>
              )}
            </div>
          )}

          {sourceMode === 'pdf' && (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleSelectedFile(e.dataTransfer.files?.[0]);
              }}
              className={`block py-12 px-6 text-center border-2 border-dashed rounded-xl cursor-pointer transition-colors space-y-3 ${
                dragActive ? 'border-navy-900 bg-slate-50' : 'border-slate-200 hover:border-navy-900/40'
              }`}
            >
              <div className="w-11 h-11 rounded-xl bg-navy-900 text-gold-400 flex items-center justify-center mx-auto">
                <FileText className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-navy-900">
                  Selecione ou arraste o PDF da Nota Fiscal
                </p>
                <p className="text-xs text-slate-500 max-w-lg mx-auto">
                  Aceita DANFE em PDF enviada por fornecedores (até 9 MB). Os dados do emitente, produtos, NCM, quantidades e total são lidos para conferência.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold">
                <Upload className="w-4 h-4 text-gold-400" />
                Selecionar Arquivo PDF
              </span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  void handleSelectedFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="hidden"
                disabled={!canManage}
              />
            </label>
          )}

          {sourceMode === 'xml' && (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleSelectedFile(e.dataTransfer.files?.[0]);
              }}
              className={`block py-12 px-6 text-center border-2 border-dashed rounded-xl cursor-pointer transition-colors space-y-3 ${
                dragActive ? 'border-navy-900 bg-slate-50' : 'border-slate-200 hover:border-navy-900/40'
              }`}
            >
              <FileUp className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-700">
                  Selecione o arquivo XML da NF-e de compra para conferir e dar entrada.
                </p>
                <p className="text-xs text-slate-500">
                  O fornecedor e os produtos são extraídos diretamente do XML padrão SEFAZ.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold">
                <FileUp className="w-4 h-4 text-gold-400" />
                Selecionar XML NF-e
              </span>
              <input
                type="file"
                accept=".xml,text/xml,application/xml"
                onChange={(e) => {
                  void handleSelectedFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="hidden"
                disabled={!canManage}
              />
            </label>
          )}

          {parseError && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
              <span>{parseError}</span>
              <button
                type="button"
                onClick={resetEntry}
                className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold text-red-800 hover:bg-red-100 whitespace-nowrap"
              >
                Tentar novamente
              </button>
            </div>
          )}
        </div>
      )}

      {/* Estado de Carregamento (Skeleton estruturado) */}
      {loadingParse && (
        <div className="border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-bold text-navy-900">
              <RefreshCw className="w-4 h-4 animate-spin text-gold-500" />
              Lendo dados da nota fiscal{previewFileName ? ` (${previewFileName})` : ''}...
            </div>
            <span className="text-xs text-slate-500">
              Extraindo fornecedor, códigos, quantidades e valores
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {previewUrl && (
              <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-slate-50 p-2">
                {previewMime === 'application/pdf' ? (
                  <iframe
                    src={previewUrl}
                    title="Prévia do PDF"
                    className="w-full h-64 rounded bg-white"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Prévia da nota capturada"
                    referrerPolicy="no-referrer"
                    className="w-full h-64 object-contain rounded"
                  />
                )}
              </div>
            )}
            <div className={`${previewUrl ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-2.5`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <div
                  key={n}
                  className="h-10 rounded-lg bg-slate-100 animate-pulse border border-slate-200/70"
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tela de Revisão e Vínculo com Estoque */}
      {invoiceData && !loadingParse && (
        <div className="space-y-5">
          {/* Barra superior da revisão */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span className="font-bold text-navy-900">
                Origem: {invoiceData.sourceType === 'foto' ? 'Foto / Câmera' : invoiceData.sourceType === 'pdf' ? 'PDF' : 'XML SEFAZ'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{invoiceData.items.length} linha(s) lida(s)</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 font-semibold">{itemSummary.linked} vinculado(s)</span>
              <span aria-hidden="true">·</span>
              <span className="text-navy-900 font-semibold">{itemSummary.created} novo(s)</span>
              {itemSummary.skipped > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500">{itemSummary.skipped} ignorado(s)</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {previewUrl && (
                <button
                  type="button"
                  onClick={() => setShowPreviewPane(!showPreviewPane)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
                >
                  {showPreviewPane ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPreviewPane ? 'Ocultar Prévia' : 'Ver Foto / PDF'}
                </button>
              )}
              <button
                type="button"
                onClick={resetEntry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Trocar Documento
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Prévia lateral da foto ou PDF (quando existir) */}
            {previewUrl && showPreviewPane && (
              <div className="xl:col-span-4 border border-slate-200 rounded-xl bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                  <span className="font-semibold text-navy-900 truncate max-w-[220px]">
                    {previewFileName || 'Documento capturado'}
                  </span>
                  <span>Conferência visual</span>
                </div>
                {previewMime === 'application/pdf' ? (
                  <iframe
                    src={previewUrl}
                    title="Prévia da Nota Fiscal em PDF"
                    className="w-full h-[520px] rounded-lg border border-slate-200 bg-white"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Foto da nota fiscal para conferência"
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[520px] object-contain rounded-lg border border-slate-200 bg-white"
                  />
                )}
              </div>
            )}

            {/* Cabeçalho editável + Grade de Itens */}
            <div className={`${previewUrl && showPreviewPane ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-4 min-w-0`}>
              {/* Dados da Nota e Fornecedor */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Nº da Nota</label>
                  <input
                    value={invoiceData.nfeNumber}
                    onChange={(e) => setInvoiceData({ ...invoiceData, nfeNumber: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold text-navy-900"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Data Emissão</label>
                  <input
                    type="date"
                    value={invoiceData.issueDate}
                    onChange={(e) => {
                      setInvoiceData({ ...invoiceData, issueDate: e.target.value });
                      setFinancialDate(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-500 font-medium mb-1">
                    Fornecedor {matchedSupplier ? `· Já cadastrado (${matchedSupplier.name})` : '· Novo fornecedor'}
                  </label>
                  <input
                    value={invoiceData.supplier.name}
                    onChange={(e) =>
                      setInvoiceData({
                        ...invoiceData,
                        supplier: { ...invoiceData.supplier, name: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">CNPJ Fornecedor</label>
                  <input
                    value={invoiceData.supplier.cnpj}
                    onChange={(e) =>
                      setInvoiceData({
                        ...invoiceData,
                        supplier: { ...invoiceData.supplier, cnpj: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-500 font-medium mb-1">Chave de Acesso / Ref.</label>
                  <input
                    value={invoiceData.nfeKey}
                    onChange={(e) => setInvoiceData({ ...invoiceData, nfeKey: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Total da Nota (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={invoiceData.totalValue}
                    onChange={(e) =>
                      setInvoiceData({ ...invoiceData, totalValue: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold text-right text-navy-900 tabular-nums"
                  />
                </div>
              </div>

              {/* Ações da Tabela de Itens */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="font-bold text-navy-900">
                  Conferência e Vínculo dos Produtos ao Estoque
                </p>
                <button
                  type="button"
                  onClick={handleAddManualRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 font-semibold whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar Item
                </button>
              </div>

              {/* Tabela Editável */}
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-navy-900 text-white">
                      <th className="py-2.5 px-3 min-w-[210px]">Item da Nota (Editável)</th>
                      <th className="py-2.5 px-3 min-w-[210px]">Destino no Estoque</th>
                      <th className="py-2.5 px-3 text-right">Qtd</th>
                      <th className="py-2.5 px-3 text-right">Custo Un.</th>
                      <th className="py-2.5 px-3 text-right">Venda Un.</th>
                      <th className="py-2.5 px-2">Rua / Prat. / Box</th>
                      <th className="py-2.5 px-2 text-center">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {invoiceData.items.map((item) => {
                      const matchedProd =
                        item.matchMode === 'link'
                          ? products.find((p) => p.id === item.matchedProductId)
                          : undefined;
                      const isSkipped = item.matchMode === 'skip';

                      return (
                        <tr key={item.localId} className={isSkipped ? 'bg-slate-50 opacity-60' : 'bg-white'}>
                          <td className="py-2.5 px-3 align-top space-y-1.5">
                            <input
                              disabled={isSkipped}
                              value={item.name}
                              onChange={(e) => updateItemRow(item.localId, { name: e.target.value })}
                              placeholder="Descrição do produto"
                              className="w-full px-2 py-1 rounded border border-slate-300 font-semibold text-slate-900 text-xs"
                            />
                            <div className="grid grid-cols-3 gap-1">
                              <input
                                disabled={isSkipped}
                                value={item.code}
                                onChange={(e) => updateItemRow(item.localId, { code: e.target.value })}
                                placeholder="SKU/Cód"
                                className="px-1.5 py-1 rounded border border-slate-200 font-mono text-[11px]"
                              />
                              <input
                                disabled={isSkipped}
                                value={item.ncm}
                                onChange={(e) => updateItemRow(item.localId, { ncm: e.target.value })}
                                placeholder="NCM"
                                className="px-1.5 py-1 rounded border border-slate-200 font-mono text-[11px]"
                              />
                              <input
                                disabled={isSkipped}
                                value={item.unit}
                                onChange={(e) => updateItemRow(item.localId, { unit: e.target.value })}
                                placeholder="UN"
                                className="px-1.5 py-1 rounded border border-slate-200 font-mono text-[11px] uppercase"
                              />
                            </div>
                          </td>

                          <td className="py-2.5 px-3 align-top space-y-1.5">
                            <select
                              disabled={isSkipped}
                              value={item.matchMode === 'link' ? item.matchedProductId : '__CREATE__'}
                              onChange={(e) => {
                                const val = e.target.value;
                                handleSelectMatchedProduct(
                                  item.localId,
                                  val === '__CREATE__' ? '' : val
                                );
                              }}
                              className={`w-full px-2 py-1.5 rounded border text-xs font-medium ${
                                matchedProd
                                  ? 'border-emerald-400 bg-emerald-50/40 text-emerald-950'
                                  : 'border-slate-300 bg-white text-navy-900'
                              }`}
                            >
                              <option value="__CREATE__">+ Criar como Novo Produto</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  Vincular: {p.name} ({p.sku})
                                </option>
                              ))}
                            </select>

                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                              {matchedProd ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                  <Link2 className="w-3 h-3" />
                                  {item.autoMatchedHint || 'Vinculado'} · Saldo: {matchedProd.stockQty} →{' '}
                                  {Number((matchedProd.stockQty + item.qty).toFixed(2))}
                                </span>
                              ) : (
                                <select
                                  disabled={isSkipped}
                                  value={item.brandId}
                                  onChange={(e) => updateItemRow(item.localId, { brandId: e.target.value })}
                                  className="w-full px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px]"
                                >
                                  <option value="">Sem marca</option>
                                  {brands.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-2 align-top text-right">
                            <input
                              disabled={isSkipped}
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={item.qty}
                              onChange={(e) => {
                                const qty = Math.max(0.01, Number(e.target.value) || 0);
                                updateItemRow(item.localId, {
                                  qty,
                                  totalCost: Number((qty * item.unitCost).toFixed(2)),
                                });
                              }}
                              className="w-16 px-2 py-1 rounded border border-slate-300 text-right font-mono tabular-nums"
                            />
                          </td>

                          <td className="py-2.5 px-2 align-top text-right">
                            <input
                              disabled={isSkipped}
                              type="number"
                              step="0.01"
                              min="0"
                              value={item.unitCost}
                              onChange={(e) => {
                                const unitCost = Math.max(0, Number(e.target.value) || 0);
                                updateItemRow(item.localId, {
                                  unitCost,
                                  totalCost: Number((item.qty * unitCost).toFixed(2)),
                                  salePrice: item.salePriceCustomized
                                    ? item.salePrice
                                    : Number((unitCost * (1 + defaultMargin / 100)).toFixed(2)),
                                });
                              }}
                              className="w-20 px-2 py-1 rounded border border-slate-300 text-right font-mono tabular-nums"
                            />
                          </td>

                          <td className="py-2.5 px-2 align-top text-right">
                            <input
                              disabled={isSkipped}
                              type="number"
                              step="0.01"
                              min="0"
                              value={item.salePrice}
                              onChange={(e) =>
                                updateItemRow(item.localId, {
                                  salePrice: Number(e.target.value) || 0,
                                  salePriceCustomized: true,
                                })
                              }
                              className="w-20 px-2 py-1 rounded border border-slate-300 text-right font-mono tabular-nums"
                            />
                          </td>

                          <td className="py-2.5 px-2 align-top">
                            <div className="flex gap-1">
                              <input
                                disabled={isSkipped}
                                value={item.aisle}
                                onChange={(e) => updateItemRow(item.localId, { aisle: e.target.value })}
                                placeholder="Rua"
                                className="w-11 px-1.5 py-1 rounded border border-slate-300 text-[11px]"
                              />
                              <input
                                disabled={isSkipped}
                                value={item.shelf}
                                onChange={(e) => updateItemRow(item.localId, { shelf: e.target.value })}
                                placeholder="Prat"
                                className="w-11 px-1.5 py-1 rounded border border-slate-300 text-[11px]"
                              />
                              <input
                                disabled={isSkipped}
                                value={item.bin}
                                onChange={(e) => updateItemRow(item.localId, { bin: e.target.value })}
                                placeholder="Box"
                                className="w-11 px-1.5 py-1 rounded border border-slate-300 text-[11px]"
                              />
                            </div>
                          </td>

                          <td className="py-2.5 px-2 align-top text-center">
                            <button
                              type="button"
                              title={isSkipped ? 'Reativar item' : 'Ignorar este item na entrada'}
                              onClick={() =>
                                updateItemRow(item.localId, {
                                  matchMode: isSkipped
                                    ? item.matchedProductId
                                      ? 'link'
                                      : 'create'
                                    : 'skip',
                                })
                              }
                              className={`p-1.5 rounded-lg border text-xs transition-colors ${
                                isSkipped
                                  ? 'border-navy-900 bg-navy-900 text-white'
                                  : 'border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200'
                              }`}
                            >
                              {isSkipped ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Opção de Lançamento Financeiro */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={!canPostFinancial}
                      checked={canPostFinancial && postToFinancial}
                      onChange={(e) => setPostToFinancial(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-navy-900"
                    />
                    <span className="font-bold text-navy-900">
                      Lançar saída desta compra no Financeiro ({formatBRL(invoiceData.totalValue || itemSummary.totalItemsValue)})
                    </span>
                  </label>
                  {!canPostFinancial && (
                    <span className="text-[11px] text-slate-500">
                      Disponível para perfis com acesso ao Financeiro ou Caixa
                    </span>
                  )}
                </div>

                {canPostFinancial && postToFinancial && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="block text-slate-500 mb-1">Data do Lançamento</label>
                      <input
                        type="date"
                        value={financialDate}
                        onChange={(e) => setFinancialDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Forma de Pagamento</label>
                      <select
                        value={financialMethod}
                        onChange={(e) => setFinancialMethod(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="Boleto Bancário">Boleto Bancário</option>
                        <option value="Pix">Pix</option>
                        <option value="Transferência">Transferência / TED</option>
                        <option value="Cartão Corporativo">Cartão Corporativo</option>
                        <option value="Dinheiro">Dinheiro</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Categoria de Despesa</label>
                      <select
                        value={financialCategory}
                        onChange={(e) => setFinancialCategory(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        {expenseCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Botões Finais */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={resetEntry}
                  disabled={committing}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  disabled={!canManage || committing}
                  onClick={handleCommitEntry}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold transition-colors disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {committing
                    ? 'Gravando Entrada...'
                    : canPostFinancial && postToFinancial
                      ? 'Confirmar Entrada no Estoque e Financeiro'
                      : 'Confirmar Entrada no Estoque'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
