import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileCheck2, KeyRound, Printer, Shield, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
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
  generateSequenceNumber,
} from '../lib/format';
import { FiscalInvoice, Sale, ServiceOrder } from '../types/erp';
import { PrintDocumentPayload } from '../components/PrintCenter';

export function FiscalModule({
  invoices,
  sales,
  serviceOrders,
  preselectedGeneralSales,
  preselectedOs,
  onClearPreselection,
  onToast,
  onPrint,
}: {
  invoices: FiscalInvoice[];
  sales: Sale[];
  serviceOrders: ServiceOrder[];
  preselectedGeneralSales: Sale[];
  preselectedOs: ServiceOrder | null;
  onClearPreselection: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
  onPrint: (docData: PrintDocumentPayload) => void;
}) {
  const { currentUserUid, storeSettings, hasPermission } = useAuth();
  const canEmit = hasPermission('canEmitFiscal');

  const [tab, setTab] = useState<'emitir' | 'consultar' | 'certificado'>(
    preselectedGeneralSales.length || preselectedOs ? 'emitir' : 'emitir'
  );

  // Certificado A1 Soluti
  const [pfxBase64, setPfxBase64] = useState('');
  const [pfxFileName, setPfxFileName] = useState('');
  const [pfxPassword, setPfxPassword] = useState('');
  const [pfxLoading, setPfxLoading] = useState(false);

  // Emissão
  const [docType, setDocType] = useState<'NFE' | 'NFSE' | 'NFE_GERAL'>(
    preselectedOs ? 'NFSE' : preselectedGeneralSales.length ? 'NFE_GERAL' : 'NFE'
  );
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

  const handleEmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserUid || !canEmit) return;

    let clientName = 'Consumidor Final';
    let clientDocument = '';
    let clientId = '';
    let items: Array<{ code?: string; name: string; unit?: string; qty: number; unitPrice: number; total: number }> = [];
    let totalValue = 0;
    let relatedSaleIds: string[] = [];
    let relatedOsId = '';

    if (docType === 'NFE') {
      const s = sales.find((item) => item.id === selectedSaleId);
      if (!s) {
        onToast('error', 'Selecione uma venda paga para emitir NF-e.');
        return;
      }
      clientName = s.clientName;
      clientDocument = s.clientDocument || '';
      clientId = s.clientId || '';
      items = s.items.map((it) => ({
        code: it.sku,
        name: it.name,
        unit: it.unit,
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
      clientName = picked.length === 1 ? picked[0].clientName : 'Consumidor / Consolidado Cupons';
      clientDocument = picked.length === 1 ? picked[0].clientDocument || '' : '';
      items = picked.flatMap((s) =>
        s.items.map((it) => ({
          code: it.sku,
          name: `${it.name} (${s.nonFiscalReceiptNumber || s.number})`,
          unit: it.unit,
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
      items = [
        {
          code: os.number,
          name: `${os.serviceType} — ${os.description || 'Prestação de serviço técnico'}`,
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
    const nfNumber = generateSequenceNumber(docType === 'NFSE' ? 'NFSE' : 'NFE');
    const accessKey = `35${new Date().toISOString().slice(2, 4)}${new Date().toISOString().slice(5, 7)}0000000000010055001${String(Math.floor(100000000 + Math.random() * 900000000))}${String(Math.floor(1000000000 + Math.random() * 8999999999))}`.slice(0, 44);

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
          store: {
            name: storeSettings.storeName,
            cnpj: storeSettings.cnpj,
            address: storeSettings.address,
            city: storeSettings.city,
            state: storeSettings.state,
          },
          client: { name: clientName, document: clientDocument },
          items,
          totalValue,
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

      const batch = erpWriteBatch();
      batch.set(erpDoc('fiscal_invoices', invId), {
        docType,
        number: nfNumber,
        series: '1',
        accessKey,
        environment: 'homologacao',
        clientId,
        clientName,
        clientDocument,
        relatedSaleIds,
        relatedOsId,
        totalValue: Number(totalValue.toFixed(2)),
        status: 'autorizada_homologacao',
        signedWithCertCN: json.signedWithCertCN || 'Homologação',
        xmlContent: json.signedXml,
        issuedByUid: currentUserUid,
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
      onToast('success', `Nota ${nfNumber} gerada e assinada em Homologação!`);
      setTab('consultar');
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
                ({storeSettings.certA1.status === 'valido' ? 'Válido' : 'Vencido'})
              </p>
            </div>
          ) : (
            <div>
              <p className="font-bold text-navy-900">Certificado Digital A1 (.pfx Soluti) ainda não validado</p>
              <p className="text-slate-500">
                Você já pode testar emissões em Homologação ou ir na aba &quot;Certificado A1 Soluti&quot; para validar seu arquivo .pfx.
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
          <div>
            <h3 className="text-base font-bold text-navy-900">Emissão Fiscal (Ambiente de Homologação)</h3>
            <p className="text-slate-500 mt-0.5">
              Gere e assine XML de NF-e de produto, NFS-e de serviço ou Nota Fiscal Geral consolidando cupons não fiscais.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { id: 'NFE', title: 'NF-e de Produto', desc: 'Emitir a partir de uma venda paga' },
              { id: 'NFSE', title: 'NFS-e de Serviço', desc: 'Emitir a partir de uma OS concluída' },
              { id: 'NFE_GERAL', title: 'NF-e Geral (Consolidada)', desc: 'Unir vários cupons não fiscais' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDocType(opt.id as typeof docType)}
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
                    {s.number} · {s.clientName} — {formatBRL(s.total)}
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

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!canEmit || emitting}
              className="px-5 py-3 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-xs disabled:opacity-50"
            >
              {emitting ? 'Gerando e Assinando XML...' : 'Gerar & Assinar Nota Fiscal (Homologação)'}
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
                        ) : (
                          <span className="text-emerald-700 font-semibold">Autorizada (Homol.)</span>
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
