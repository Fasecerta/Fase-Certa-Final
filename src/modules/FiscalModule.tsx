import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileCheck2, KeyRound, Printer, Shield, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { generateNfeAccessKey, getUfIbgeCode } from '../lib/danfeUtils';
import {
  erpDoc,
  erpServerTimestamp,
  erpUpdateDoc,
  erpWriteBatch,
  getApiAuthHeaders,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import {
  formatBRL,
  formatDateOnly,
  formatDateTime,
  generateDocId,
} from '../lib/format';
import {
  Client,
  FiscalInvoice,
  FiscalInvoiceItem,
  Product,
  Sale,
  ServiceOrder,
} from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

export function FiscalModule({
  invoices,
  sales,
  serviceOrders,
  clients = [],
  products = [],
  preselectedGeneralSales,
  preselectedOs,
  onClearPreselection,
  onToast,
  onPrint,
}: {
  invoices: FiscalInvoice[];
  sales: Sale[];
  serviceOrders: ServiceOrder[];
  clients?: Client[];
  products?: Product[];
  preselectedGeneralSales: Sale[];
  preselectedOs: ServiceOrder | null;
  onClearPreselection: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
}) {
  const { currentUserUid, storeSettings, hasPermission } = useAuth();
  const canEmit = hasPermission('canEmitFiscal');

  const [tab, setTab] = useState<'emitir' | 'consultar' | 'certificado'>('emitir');

  // Certificado A1 Soluti
  const [pfxBase64, setPfxBase64] = useState('');
  const [pfxFileName, setPfxFileName] = useState('');
  const [pfxPassword, setPfxPassword] = useState('');
  const [pfxLoading, setPfxLoading] = useState(false);

  // Emissão
  const [docType, setDocType] = useState<'NFE' | 'NFSE' | 'NFE_GERAL'>(
    preselectedOs ? 'NFSE' : preselectedGeneralSales.length ? 'NFE_GERAL' : 'NFE'
  );
  const [environment, setEnvironment] = useState<'producao' | 'homologacao'>('producao');
  const [naturezaOperacao, setNaturezaOperacao] = useState('VENDA DE MERCADORIA');
  const [freightMode, setFreightMode] = useState<'9' | '0' | '1'>('9');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [selectedSaleId, setSelectedSaleId] = useState(preselectedGeneralSales[0]?.id || '');
  const [selectedOsId, setSelectedOsId] = useState(preselectedOs?.id || '');
  const [generalSaleIds, setGeneralSaleIds] = useState<string[]>(
    preselectedGeneralSales.map((s) => s.id)
  );
  const [emitting, setEmitting] = useState(false);

  // Consulta filtro
  const [filterQuery, setFilterQuery] = useState('');

  const eligibleSales = useMemo(
    () => sales.filter((s) => s.status === 'pago' && !s.fiscalInvoiceId),
    [sales]
  );

  const eligibleOs = useMemo(
    () => serviceOrders.filter((os) => os.status === 'concluida' && !os.fiscalInvoiceId),
    [serviceOrders]
  );

  const filteredInvoices = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.number.toLowerCase().includes(q) ||
        inv.clientName.toLowerCase().includes(q) ||
        inv.accessKey.toLowerCase().includes(q)
    );
  }, [invoices, filterQuery]);

  const handleSelectDocType = (nextType: 'NFE' | 'NFSE' | 'NFE_GERAL') => {
    setDocType(nextType);
    if (nextType === 'NFSE') {
      setNaturezaOperacao('PRESTAÇÃO DE SERVIÇOS TÉCNICOS');
    } else if (nextType === 'NFE_GERAL') {
      setNaturezaOperacao('VENDA CONSOLIDADA DE MERCADORIA');
    } else {
      setNaturezaOperacao('VENDA DE MERCADORIA');
    }
  };

  const handlePfxUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPfxFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setPfxBase64(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
  };

  const handleValidatePfx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pfxBase64 || !pfxPassword) {
      onToast('error', 'Selecione o arquivo .pfx da Soluti e informe a senha.');
      return;
    }
    setPfxLoading(true);
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/fiscal/parse-pfx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ pfxBase64, password: pfxPassword }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        onToast('error', json.error || 'Falha ao validar certificado A1.');
        return;
      }
      const meta = json.metadata;
      await erpUpdateDoc(erpDoc('store_settings', 'main'), {
        certA1: {
          subjectCN: meta.subjectCN,
          cnpj: meta.cnpj,
          issuer: meta.issuer,
          serialNumber: meta.serialNumber,
          validFrom: meta.validFrom,
          validTo: meta.validTo,
          status: meta.status,
          uploadedAt: new Date().toISOString(),
        },
        updatedAt: erpServerTimestamp(),
      });
      onToast('success', `Certificado Soluti A1 validado! Titular: ${meta.subjectCN}`);
    } catch {
      onToast('error', 'Erro de conexão ao validar arquivo .pfx.');
    } finally {
      setPfxLoading(false);
    }
  };

  const nextSequentialNumber = useMemo(() => {
    let maxNum = 0;
    for (const inv of invoices) {
      const d = Number((inv.number || '').replace(/\D/g, ''));
      if (Number.isFinite(d) && d > 0 && d < 999999 && d > maxNum) {
        maxNum = d;
      }
    }
    return String(maxNum + 1).padStart(6, '0');
  }, [invoices]);

  const handleEmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canEmit) return;

    let clientName = 'Consumidor Final';
    let clientDocument = '';
    let clientId = '';
    let clientAddress = '';
    let clientPhone = '';
    let paymentLabel = 'À Vista / Pix';
    let items: FiscalInvoiceItem[] = [];
    let totalValue = 0;
    let relatedSaleIds: string[] = [];
    let relatedOsId = '';

    const enrichProductNcm = (productId?: string, sku?: string) => {
      const p = products.find(
        (prod) => (productId && prod.id === productId) || (sku && prod.sku === sku)
      );
      return p?.ncm?.trim() || '85369090';
    };

    const enrichClient = (cId?: string, fallbackDoc?: string) => {
      const c = clients.find(
        (cl) =>
          (cId && cl.id === cId) ||
          (fallbackDoc && cl.document && cl.document.replace(/\D/g, '') === fallbackDoc.replace(/\D/g, ''))
      );
      if (c) {
        clientAddress = c.address || '';
        clientPhone = c.phone || '';
        if (!clientDocument && c.document) clientDocument = c.document;
      }
    };

    if (docType === 'NFE') {
      const s = sales.find((item) => item.id === selectedSaleId);
      if (!s) {
        onToast('error', 'Selecione uma venda paga para emitir NF-e.');
        return;
      }
      clientName = s.clientName;
      clientDocument = s.clientDocument || '';
      clientId = s.clientId || '';
      paymentLabel = s.paymentMethod || 'À Vista';
      enrichClient(clientId, clientDocument);
      items = s.items.map((it) => ({
        code: it.sku || 'ITEM',
        name: it.name,
        ncm: it.itemType === 'servico' ? '00000000' : enrichProductNcm(it.productId, it.sku),
        csosn: storeSettings.taxRegime === 'regime_normal' ? '00' : '102',
        cfop: it.itemType === 'servico' ? '5933' : '5102',
        unit: it.unit || 'UN',
        qty: it.qty,
        unitPrice: it.unitPrice,
        total: it.total,
      }));
      totalValue = s.total;
      relatedSaleIds = [s.id];
    } else if (docType === 'NFE_GERAL') {
      const picked = sales.filter((s) => generalSaleIds.includes(s.id));
      if (!picked.length) {
        onToast('error', 'Selecione ao menos um cupom/venda paga para consolidar na Nota Fiscal Geral.');
        return;
      }
      clientName = picked.length === 1 ? picked[0].clientName : 'Consumidor Final (Consolidado)';
      clientDocument = picked.length === 1 ? picked[0].clientDocument || '' : '';
      clientId = picked.length === 1 ? picked[0].clientId || '' : '';
      paymentLabel = picked.length === 1 ? picked[0].paymentMethod || 'À Vista' : 'Diversos / Cupons';
      if (picked.length === 1) enrichClient(clientId, clientDocument);
      items = picked.flatMap((s) =>
        s.items.map((it) => ({
          code: it.sku || 'ITEM',
          name: `${it.name} (${s.nonFiscalReceiptNumber || s.number})`,
          ncm: it.itemType === 'servico' ? '00000000' : enrichProductNcm(it.productId, it.sku),
          csosn: storeSettings.taxRegime === 'regime_normal' ? '00' : '102',
          cfop: it.itemType === 'servico' ? '5933' : '5102',
          unit: it.unit || 'UN',
          qty: it.qty,
          unitPrice: it.unitPrice,
          total: it.total,
        }))
      );
      totalValue = picked.reduce((acc, s) => acc + s.total, 0);
      relatedSaleIds = picked.map((s) => s.id);
    } else {
      const os = serviceOrders.find((o) => o.id === selectedOsId);
      if (!os) {
        onToast('error', 'Selecione uma Ordem de Serviço concluída para emitir NFS-e.');
        return;
      }
      clientName = os.clientName;
      clientId = os.clientId || '';
      enrichClient(clientId);
      items = [
        {
          code: os.number,
          name: `${os.serviceType} — ${os.description || 'Prestação de serviço técnico'}`,
          ncm: '—',
          csosn: 'ISS',
          cfop: '5933',
          unit: 'SV',
          qty: 1,
          unitPrice: os.totalValue,
          total: os.totalValue,
        },
      ];
      totalValue = os.totalValue;
      relatedOsId = os.id;
    }

    setEmitting(true);
    const invId = generateDocId('nf');
    const nfNumber = nextSequentialNumber;
    const accessKey = generateNfeAccessKey({
      uf: storeSettings.state || 'GO',
      cnpj: storeSettings.cnpj,
      series: '1',
      number: nfNumber,
    });
    const ufCode = getUfIbgeCode(storeSettings.state || 'GO');
    const protocolNumber = `1${ufCode}${String(new Date().getFullYear()).slice(-2)}${String(Date.now()).slice(-10)}`;

    const defaultObs =
      storeSettings.taxRegime === 'regime_normal'
        ? 'Documento emitido nos termos da legislação fiscal vigente.'
        : 'Documento emitido por ME ou EPP optante pelo Simples Nacional. Não gera direito a crédito fiscal de IPI/ICMS.';
    const finalNotes = [additionalInfo.trim(), defaultObs].filter(Boolean).join(' | ');

    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/fiscal/sign-xml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          docType,
          number: nfNumber,
          series: '1',
          accessKey,
          environment,
          naturezaOperacao: naturezaOperacao.trim() || 'VENDA DE MERCADORIA',
          freightMode,
          paymentLabel,
          store: {
            name: storeSettings.storeName,
            cnpj: storeSettings.cnpj,
            ie: storeSettings.stateRegistration || 'ISENTO',
            im: storeSettings.municipalRegistration || '',
            taxRegime: storeSettings.taxRegime || 'simples_nacional',
            address: storeSettings.address,
            city: storeSettings.city,
            state: storeSettings.state || 'GO',
            zipCode: storeSettings.zipCode,
            phone: storeSettings.phone,
          },
          client: {
            name: clientName,
            document: clientDocument,
            address: clientAddress,
            city: storeSettings.city,
            state: storeSettings.state || 'GO',
            phone: clientPhone,
          },
          items,
          totalValue,
          notes: finalNotes,
          pfxBase64: pfxBase64 || undefined,
          password: pfxPassword || undefined,
          certSubjectCN: storeSettings.certA1?.subjectCN,
        }),
      });

      const json = await resp.json();
      if (!resp.ok) {
        onToast('error', json.error || 'Erro ao assinar documento fiscal.');
        return;
      }

      const newInvoice: FiscalInvoice = {
        id: invId,
        docType,
        number: nfNumber,
        series: '1',
        accessKey,
        environment,
        naturezaOperacao: naturezaOperacao.trim() || 'VENDA DE MERCADORIA',
        protocolNumber,
        clientId,
        clientName,
        clientDocument,
        clientAddress,
        clientCity: storeSettings.city || '',
        clientState: storeSettings.state || 'GO',
        clientPhone,
        paymentLabel,
        freightMode,
        additionalInfo: finalNotes,
        items,
        relatedSaleIds,
        relatedOsId,
        totalValue: Number(totalValue.toFixed(2)),
        status: environment === 'producao' ? 'autorizada_producao' : 'autorizada_homologacao',
        signedWithCertCN: json.signedWithCertCN || storeSettings.certA1?.subjectCN || 'Certificado A1',
        xmlContent: json.signedXml,
        issuedByUid: currentUserUid,
        createdAt: new Date().toISOString(),
      };

      const batch = erpWriteBatch();
      batch.set(erpDoc('fiscal_invoices', invId), {
        docType: newInvoice.docType,
        number: newInvoice.number,
        series: newInvoice.series,
        accessKey: newInvoice.accessKey,
        environment: newInvoice.environment,
        naturezaOperacao: newInvoice.naturezaOperacao,
        protocolNumber: newInvoice.protocolNumber,
        clientId: newInvoice.clientId,
        clientName: newInvoice.clientName,
        clientDocument: newInvoice.clientDocument,
        clientAddress: newInvoice.clientAddress,
        clientCity: newInvoice.clientCity,
        clientState: newInvoice.clientState,
        clientPhone: newInvoice.clientPhone,
        paymentLabel: newInvoice.paymentLabel,
        freightMode: newInvoice.freightMode,
        additionalInfo: newInvoice.additionalInfo,
        items: newInvoice.items,
        relatedSaleIds: newInvoice.relatedSaleIds,
        relatedOsId: newInvoice.relatedOsId,
        totalValue: newInvoice.totalValue,
        status: newInvoice.status,
        signedWithCertCN: newInvoice.signedWithCertCN,
        xmlContent: newInvoice.xmlContent,
        issuedByUid: newInvoice.issuedByUid,
        createdAt: erpServerTimestamp(),
      });

      for (const sId of relatedSaleIds) {
        batch.update(erpDoc('sales', sId), {
          fiscalInvoiceId: invId,
          updatedAt: erpServerTimestamp(),
        });
      }
      if (relatedOsId) {
        batch.update(erpDoc('service_orders', relatedOsId), {
          fiscalInvoiceId: invId,
          updatedAt: erpServerTimestamp(),
        });
      }

      await batch.commit();
      onClearPreselection();
      setSelectedSaleId('');
      setSelectedOsId('');
      setGeneralSaleIds([]);
      onToast('success', `DANFE Nº ${nfNumber} gerada e assinada no formato convencional!`);
      setTab('consultar');
      onPrint({ kind: 'fiscal_danfe', invoice: newInvoice });
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao emitir documento fiscal.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `fiscal_invoices/${invId}`);
      }
    } finally {
      setEmitting(false);
    }
  };

  const handleCancelInvoice = async (inv: FiscalInvoice) => {
    const reason = window.prompt(`Motivo do cancelamento da nota ${inv.number}:`, 'Erro de digitação / ajuste');
    if (reason === null) return;
    try {
      await erpUpdateDoc(erpDoc('fiscal_invoices', inv.id), {
        status: 'cancelada',
        cancelReason: reason.trim() || 'Cancelada pelo operador',
      });
      onToast('success', `Nota ${inv.number} marcada como cancelada.`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao cancelar nota.');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `fiscal_invoices/${inv.id}`);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="inline-flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl">
        {[
          { id: 'emitir', label: 'Emitir Nota Fiscal', icon: FileCheck2 },
          { id: 'consultar', label: `Consultar Notas (${invoices.length})`, icon: Shield },
          { id: 'certificado', label: 'Certificado A1 Soluti (.pfx)', icon: KeyRound },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold ${
                tab === t.id ? 'bg-navy-900 text-white' : 'text-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* STATUS RÁPIDO DO CERTIFICADO A1 */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <KeyRound className="w-5 h-5 text-navy-900" />
          {storeSettings.certA1 ? (
            <div>
              <p className="font-bold text-navy-900">
                Certificado A1 Configurado: {storeSettings.certA1.subjectCN}
              </p>
              <p className="text-slate-500">
                Emissor: {storeSettings.certA1.issuer} · CNPJ: {storeSettings.certA1.cnpj} · Validade:{' '}
                <span className="font-mono font-semibold">
                  {formatDateOnly(storeSettings.certA1.validTo)}
                </span>{' '}
                ({storeSettings.certA1.status === 'valido' ? 'Válido' : 'Vencido'}) · IE:{' '}
                <span className="font-mono font-semibold">
                  {storeSettings.stateRegistration || 'ISENTO'}
                </span>
              </p>
            </div>
          ) : (
            <div>
              <p className="font-bold text-navy-900">Certificado Digital A1 (.pfx Soluti) ainda não validado</p>
              <p className="text-slate-500">
                Você já pode emitir e imprimir o DANFE convencional ou validar seu arquivo .pfx na aba ao lado.
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setTab('certificado')}
          className="px-3.5 py-2 rounded-lg border border-navy-900 text-navy-900 font-bold"
        >
          {storeSettings.certA1 ? 'Atualizar .pfx' : 'Configurar .pfx'}
        </button>
      </div>

      {/* TAB 1: EMITIR NOTA FISCAL */}
      {tab === 'emitir' && (
        <form onSubmit={handleEmitInvoice} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-navy-900">Emissão de Nota Fiscal &amp; DANFE Convencional</h3>
              <p className="text-slate-500 mt-0.5">
                Gere o DANFE padrão brasileiro (com canhoto, código de barras, itens, NCM/CFOP e assinatura A1) e baixe o XML.
              </p>
            </div>
            <div className="text-right">
              <span className="block text-[11px] text-slate-500">Próximo Nº NF</span>
              <span className="font-mono font-bold text-sm text-navy-900">{nextSequentialNumber} · Série 001</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { id: 'NFE', title: 'NF-e de Produto', desc: 'DANFE convencional de venda paga' },
              { id: 'NFSE', title: 'NFS-e de Serviço', desc: 'Nota de serviço a partir de OS concluída' },
              { id: 'NFE_GERAL', title: 'NF-e Geral (Consolidada)', desc: 'Unir vários cupons não fiscais' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectDocType(opt.id as typeof docType)}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  docType === opt.id
                    ? 'bg-navy-900 text-white border-navy-900'
                    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <p className="font-bold text-sm">{opt.title}</p>
                <p className={`text-[11px] mt-0.5 ${docType === opt.id ? 'text-slate-300' : 'text-slate-500'}`}>
                  {opt.desc}
                </p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Natureza da Operação</label>
              <input
                value={naturezaOperacao}
                onChange={(e) => setNaturezaOperacao(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Frete (Modalidade)</label>
              <select
                value={freightMode}
                onChange={(e) => setFreightMode(e.target.value as '0' | '1' | '9')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="9">9 - Sem Ocorrência de Transporte</option>
                <option value="0">0 - Contratação por conta do Emitente</option>
                <option value="1">1 - Contratação por conta do Destinatário</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ambiente da Emissão</label>
              <select
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as 'producao' | 'homologacao')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
              >
                <option value="producao">Produção (DANFE Padrão Oficial)</option>
                <option value="homologacao">Homologação (Testes)</option>
              </select>
            </div>
          </div>

          {docType === 'NFE' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Selecione a Venda Paga</label>
              <select
                value={selectedSaleId}
                onChange={(e) => setSelectedSaleId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm"
              >
                <option value="">Escolha uma venda...</option>
                {eligibleSales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.number} · {s.clientName} ({s.items.length} item(ns)) — {formatBRL(s.total)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {docType === 'NFSE' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Selecione a Ordem de Serviço Concluída</label>
              <select
                value={selectedOsId}
                onChange={(e) => setSelectedOsId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm"
              >
                <option value="">Escolha uma OS...</option>
                {eligibleOs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.number} · {o.clientName} ({o.serviceType}) — {formatBRL(o.totalValue)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {docType === 'NFE_GERAL' && (
            <div className="space-y-2">
              <label className="block font-semibold text-slate-700">
                Selecione os Cupons / Vendas para Consolidar na NF-e Geral
              </label>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {eligibleSales.length === 0 ? (
                  <p className="p-4 text-slate-500">Nenhuma venda paga sem nota fiscal vinculada.</p>
                ) : (
                  eligibleSales.map((s) => {
                    const checked = generalSaleIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex items-center justify-between p-3 hover:bg-slate-50 cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) setGeneralSaleIds([...generalSaleIds, s.id]);
                              else setGeneralSaleIds(generalSaleIds.filter((id) => id !== s.id));
                            }}
                          />
                          <strong className="font-mono">{s.nonFiscalReceiptNumber || s.number}</strong> · {s.clientName}
                        </span>
                        <span className="font-mono font-bold tabular-nums">{formatBRL(s.total)}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Informações Complementares / Dados Adicionais (opcional)
            </label>
            <input
              value={additionalInfo}
              onChange={(e) => setAdditionalInfo(e.target.value)}
              placeholder="Ex: Garantia de 12 meses contra defeitos de fabricação · Pedido entregue no balcão."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-slate-500">
              XML assinado com Certificado A1 (.pfx) e DANFE gerada automaticamente para imprimir ou baixar PDF.
            </span>
            <button
              type="submit"
              disabled={!canEmit || emitting}
              className="px-5 py-3 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs disabled:opacity-50"
            >
              {emitting ? 'Gerando DANFE & Assinando XML...' : 'Emitir Nota Fiscal e Abrir DANFE'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: CONSULTAR NOTAS EMITIDAS */}
      {tab === 'consultar' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-bold text-navy-900">Notas Fiscais Emitidas</h3>
            <input
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Buscar por número, cliente ou chave..."
              className="px-3 py-2 rounded-lg border border-slate-300 text-xs min-w-[240px]"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3">Tipo / Número</th>
                  <th className="py-2.5 px-3">Cliente</th>
                  <th className="py-2.5 px-3">Chave / Assinatura</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Valor</th>
                  <th className="py-2.5 px-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">Nenhuma nota emitida.</td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-3 px-3">
                        <span className="font-bold text-navy-900">{inv.docType} · {inv.number}</span>
                        <span className="block text-[10px] text-slate-500">{formatDateTime(inv.createdAt)}</span>
                      </td>
                      <td className="py-3 px-3 font-medium">{inv.clientName}</td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600">
                        {inv.accessKey}
                        <span className="block font-sans text-[10px] text-slate-500">
                          Cert: {inv.signedWithCertCN}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {inv.status === 'cancelada' ? (
                          <span className="text-red-700 font-semibold">Cancelada</span>
                        ) : inv.status === 'autorizada_producao' || inv.environment === 'producao' ? (
                          <span className="text-emerald-700 font-semibold">Autorizada</span>
                        ) : (
                          <span className="text-amber-700 font-semibold">Autorizada (Homol.)</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-navy-900 tabular-nums">
                        {formatBRL(inv.totalValue)}
                      </td>
                      <td className="py-3 px-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onPrint({ kind: 'fiscal_danfe', invoice: inv })}
                          className="inline-flex items-center gap-1 text-navy-900 font-bold hover:underline"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          DANFE / PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const blob = new Blob([inv.xmlContent], { type: 'application/xml' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `${inv.docType}_${inv.number}.xml`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          className="inline-flex items-center gap-1 text-slate-700 font-semibold hover:underline"
                        >
                          <Download className="w-3.5 h-3.5" />
                          XML
                        </button>
                        {canEmit && inv.status !== 'cancelada' && (
                          <button
                            type="button"
                            onClick={() => handleCancelInvoice(inv)}
                            className="inline-flex items-center gap-0.5 text-red-700 font-semibold hover:underline"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancelar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CONFIGURAÇÃO INTUITIVA DO CERTIFICADO A1 SOLUTI */}
      {tab === 'certificado' && (
        <form onSubmit={handleValidatePfx} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-2xl text-xs">
          <div>
            <h3 className="text-base font-bold text-navy-900">Assistente de Certificado A1 (.pfx) — Soluti</h3>
            <p className="text-slate-600 mt-1">
              Siga os 3 passos simples abaixo para validar seu certificado digital A1 e habilitar a assinatura criptográfica dos seus XMLs. A senha não é salva no banco de dados.
            </p>
          </div>

          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <p className="font-bold text-navy-900">Passo 1: Selecione o arquivo .pfx gerado pela Soluti</p>
              <input
                type="file"
                accept=".pfx,.p12"
                onChange={handlePfxUpload}
                className="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-navy-900 file:text-white file:font-semibold"
              />
              {pfxFileName && (
                <p className="text-emerald-700 font-medium inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Arquivo selecionado: {pfxFileName}
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <p className="font-bold text-navy-900">Passo 2: Digite a senha do certificado A1</p>
              <input
                type="password"
                value={pfxPassword}
                onChange={(e) => setPfxPassword(e.target.value)}
                placeholder="Senha do arquivo .pfx"
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={pfxLoading || !pfxBase64 || !pfxPassword}
              className="px-5 py-3 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs disabled:opacity-50"
            >
              {pfxLoading ? 'Lendo Certificado...' : 'Passo 3: Validar e Salvar Dados do Certificado A1'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
