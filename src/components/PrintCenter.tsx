import React from 'react';
import { Download, Printer, X } from 'lucide-react';
import {
  Advance,
  FiscalInvoice,
  Quote,
  Sale,
  StoreSettings,
} from '../types/erp';
import {
  formatBRL,
  formatDateOnly,
  formatDateTime,
  valorPorExtenso,
} from '../lib/format';
import { OFFICIAL_LOGO_TRANSPARENT_URL } from './FaseCertaLogo';

export type PrintDocumentPayload =
  | { kind: 'quote'; quote: Quote }
  | { kind: 'separation'; sale: Sale }
  | { kind: 'non_fiscal'; sale: Sale }
  | { kind: 'advance_receipt'; advance: Advance }
  | { kind: 'fiscal_danfe'; invoice: FiscalInvoice }
  | {
      kind: 'shopping_list';
      items: Array<{
        sku: string;
        name: string;
        brandName?: string;
        supplierName?: string;
        stockQty: number;
        minStock: number;
        idealStock: number;
        suggestedBuy: number;
        costPrice: number;
      }>;
    };

export function PrintCenterModal({
  docData,
  store,
  onClose,
}: {
  docData: PrintDocumentPayload | null;
  store: StoreSettings;
  onClose: () => void;
}) {
  if (!docData) return null;

  const isThermal = docData.kind === 'non_fiscal';

  const handleDownloadXml = (invoice: FiscalInvoice) => {
    const blob = new Blob([invoice.xmlContent], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoice.docType}_${invoice.number}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex flex-col items-center overflow-y-auto p-4 md:p-8">
      <div className="no-print w-full max-w-4xl flex items-center justify-between gap-4 bg-navy-900 text-white px-5 py-3.5 rounded-t-xl border border-navy-800">
        <div>
          <h3 className="text-base font-bold">Visualização de Impressão / PDF</h3>
          <p className="text-xs text-slate-300">
            Use &quot;Imprimir / Salvar PDF&quot; e escolha &quot;Salvar como PDF&quot; no navegador para gerar o arquivo.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {docData.kind === 'fiscal_danfe' && (
            <button
              type="button"
              onClick={() => handleDownloadXml(docData.invoice)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-700 hover:bg-navy-600 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Baixar XML
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gold-400 hover:bg-gold-300 text-navy-900 text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            Imprimir / Salvar PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-navy-800 transition-colors"
            aria-label="Fechar visualização"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div
        className={`print-only-container bg-white w-full ${
          isThermal ? 'max-w-sm thermal-80mm p-5' : 'max-w-4xl p-8'
        } rounded-b-xl shadow-lg border border-t-0 border-slate-200 text-slate-900`}
      >
        {docData.kind === 'quote' && <QuoteDocument quote={docData.quote} store={store} />}
        {docData.kind === 'separation' && <SeparationDocument sale={docData.sale} store={store} />}
        {docData.kind === 'non_fiscal' && <NonFiscalDocument sale={docData.sale} store={store} />}
        {docData.kind === 'advance_receipt' && <AdvanceReceiptDocument advance={docData.advance} store={store} />}
        {docData.kind === 'fiscal_danfe' && <FiscalDanfeDocument invoice={docData.invoice} store={store} />}
        {docData.kind === 'shopping_list' && <ShoppingListDocument items={docData.items} store={store} />}
      </div>
    </div>
  );
}

function NavyTopHeader({
  store,
  docTitle,
  docNumber,
}: {
  store: StoreSettings;
  docTitle: string;
  docNumber: string;
}) {
  return (
    <div className="bg-navy-900 text-white rounded-lg overflow-hidden border border-navy-900">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 px-6 py-5">
        {/* Endereço e contato de um lado */}
        <div className="space-y-1 text-left">
          <p className="text-lg font-bold tracking-tight text-white">
            {store.storeName}
          </p>
          {store.cnpj && (
            <p className="text-xs font-mono text-slate-200">CNPJ: {store.cnpj}</p>
          )}
          <p className="text-xs text-slate-200 max-w-md leading-relaxed">
            {store.address || 'Endereço não configurado'}
            {store.city ? ` — ${store.city}` : ''}
            {store.state ? `/${store.state}` : ''}
            {store.zipCode ? ` · CEP ${store.zipCode}` : ''}
          </p>
          <p className="text-xs text-gold-300 font-medium">
            {[store.phone, store.email].filter(Boolean).join(' · ')}
          </p>
        </div>

        {/* Logo oficial do outro lado */}
        <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
          <img
            src={store.logoDataUrl || OFFICIAL_LOGO_TRANSPARENT_URL}
            alt={store.storeName || 'Fase Certa Soluções Inteligentes'}
            className="h-16 max-w-[200px] w-auto object-contain"
            referrerPolicy="no-referrer"
          />
          <div className="text-left sm:text-right">
            <span className="text-[11px] uppercase tracking-wider text-gold-400 font-bold">
              {docTitle}
            </span>
            <p className="text-sm font-mono font-bold text-white tabular-nums">
              {docNumber}
            </p>
          </div>
        </div>
      </div>
      <div className="h-1.5 bg-gold-400 w-full" />
    </div>
  );
}

function QuoteDocument({ quote, store }: { quote: Quote; store: StoreSettings }) {
  return (
    <div className="space-y-6">
      <NavyTopHeader store={store} docTitle="Orçamento Comercial" docNumber={quote.number} />

      {/* Dados do Cliente e Condições */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border border-slate-200 rounded-lg p-4 bg-slate-50/60">
        <div className="space-y-1 text-xs">
          <p className="font-bold text-navy-900 uppercase tracking-wide text-[11px]">
            Dados do Cliente
          </p>
          <p className="text-sm font-semibold text-slate-900">{quote.clientName}</p>
          {quote.clientDocument && <p className="text-slate-600 font-mono">CPF/CNPJ: {quote.clientDocument}</p>}
          {quote.clientPhone && <p className="text-slate-600">Telefone: {quote.clientPhone}</p>}
          {quote.clientAddress && <p className="text-slate-600">Endereço: {quote.clientAddress}</p>}
        </div>
        <div className="space-y-1 text-xs sm:text-right">
          <p className="font-bold text-navy-900 uppercase tracking-wide text-[11px]">
            Informações do Orçamento
          </p>
          <p className="text-slate-700">
            Emissão: <span className="font-mono font-medium">{formatDateTime(quote.createdAt)}</span>
          </p>
          {quote.validUntil && (
            <p className="text-slate-700">
              Validade: <span className="font-mono font-medium">{formatDateOnly(quote.validUntil)}</span>
            </p>
          )}
          <p className="text-slate-700">
            Responsável: <span className="font-medium">{quote.sellerName || 'Consultor'}</span>
          </p>
        </div>
      </div>

      {/* Tabela de Itens */}
      <div className="border border-slate-300 rounded-lg overflow-hidden">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-navy-900 text-white">
              <th className="py-2.5 px-3 font-semibold w-10">#</th>
              <th className="py-2.5 px-3 font-semibold">Descrição do Produto / Serviço</th>
              <th className="py-2.5 px-3 font-semibold w-24">Tipo / Marca</th>
              <th className="py-2.5 px-3 font-semibold text-right w-16">Qtd</th>
              <th className="py-2.5 px-3 font-semibold text-right w-24">Unitário</th>
              <th className="py-2.5 px-3 font-semibold text-right w-28">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {quote.items.map((item, idx) => (
              <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums">{idx + 1}</td>
                <td className="py-2.5 px-3 font-medium text-slate-900">
                  {item.name}
                  {item.sku ? <span className="block text-[11px] font-mono text-slate-500">Cód: {item.sku}</span> : null}
                </td>
                <td className="py-2.5 px-3 text-slate-600">
                  {item.itemType === 'servico' ? 'Serviço' : item.brandName || 'Produto'}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                  {item.qty} {item.unit}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                  {formatBRL(item.unitPrice)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-semibold text-navy-900 tabular-nums">
                  {formatBRL(item.total)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totais, Chave Pix e Observações */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
        <div className="sm:col-span-7 space-y-3">
          {/* Bloco Chave Pix */}
          <div className="border border-navy-900/20 rounded-lg p-3.5 bg-amber-50/60">
            <p className="text-[11px] font-bold uppercase tracking-wide text-navy-900 mb-1">
              Pagamento Facilitado via Pix
            </p>
            {store.pixKey ? (
              <p className="text-xs text-slate-800">
                <span className="font-semibold">Chave ({store.pixType || 'Pix'}):</span>{' '}
                <span className="font-mono font-bold text-navy-900 select-all">{store.pixKey}</span>
              </p>
            ) : (
              <p className="text-xs text-slate-500">Chave Pix não cadastrada em Configurações.</p>
            )}
          </div>

          {/* Bloco Observações */}
          <div className="border border-slate-200 rounded-lg p-3.5 bg-white">
            <p className="text-[11px] font-bold uppercase tracking-wide text-navy-900 mb-1">
              Observações
            </p>
            <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
              {quote.notes || 'Orçamento sujeito à disponibilidade de estoque na data da aprovação.'}
            </p>
          </div>
        </div>

        {/* Resumo Financeiro */}
        <div className="sm:col-span-5 border border-navy-900 rounded-lg overflow-hidden self-start">
          <div className="bg-navy-900 text-white px-4 py-2 text-xs font-bold uppercase tracking-wide">
            Resumo de Valores
          </div>
          <div className="p-4 space-y-2 text-xs bg-white">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatBRL(quote.subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Desconto</span>
              <span className="font-mono tabular-nums text-red-700">- {formatBRL(quote.discount)}</span>
            </div>
            <div className="pt-2 border-t border-slate-200 flex justify-between items-baseline">
              <span className="text-sm font-bold text-navy-900">Total Geral</span>
              <span className="text-lg font-mono font-bold text-navy-900 tabular-nums">
                {formatBRL(quote.total)}
              </span>
            </div>
          </div>
          <div className="h-1 bg-gold-400" />
        </div>
      </div>

      {/* Assinatura */}
      <div className="pt-8 grid grid-cols-2 gap-8 text-center text-xs text-slate-600">
        <div className="border-t border-slate-400 pt-2">
          {store.storeName}
        </div>
        <div className="border-t border-slate-400 pt-2">
          De acordo: {quote.clientName}
        </div>
      </div>
    </div>
  );
}

function SeparationDocument({ sale, store }: { sale: Sale; store: StoreSettings }) {
  return (
    <div className="space-y-5">
      <NavyTopHeader store={store} docTitle="Ordem de Separação de Estoque" docNumber={sale.number} />

      <div className="grid grid-cols-2 gap-4 text-xs border border-slate-200 rounded-lg p-4 bg-slate-50">
        <div>
          <p><span className="font-semibold">Cliente:</span> {sale.clientName}</p>
          <p><span className="font-semibold">Vendedor:</span> {sale.sellerName || '—'}</p>
        </div>
        <div className="text-right">
          <p><span className="font-semibold">Data do Pedido:</span> <span className="font-mono">{formatDateTime(sale.createdAt)}</span></p>
          <p><span className="font-semibold">Status:</span> {sale.status === 'separado_carimbado' ? 'SEPARADO E CARIMBADO' : 'AGUARDANDO SEPARAÇÃO'}</p>
        </div>
      </div>

      <table className="w-full text-left border-collapse border border-slate-300 text-xs">
        <thead>
          <tr className="bg-navy-900 text-white">
            <th className="py-2 px-3 w-12">Conf.</th>
            <th className="py-2 px-3">Endereço no Estoque</th>
            <th className="py-2 px-3">Produto</th>
            <th className="py-2 px-3 text-right">Qtd</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {sale.items.map((item, i) => (
            <tr key={i}>
              <td className="py-3 px-3 text-center">
                <span className="inline-block w-4 h-4 border border-slate-500 rounded-xs" />
              </td>
              <td className="py-3 px-3 font-mono font-bold text-navy-900">
                {item.itemType === 'servico' ? 'SERVIÇO' : item.location || 'Sem endereçamento'}
              </td>
              <td className="py-3 px-3">
                <span className="font-semibold text-slate-900">{item.name}</span>
                {item.sku ? <span className="block text-[11px] font-mono text-slate-500">SKU: {item.sku}</span> : null}
              </td>
              <td className="py-3 px-3 text-right font-mono font-bold text-sm tabular-nums">
                {item.qty} {item.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Área do Carimbo do Estoquista */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
        <div className="border-2 border-dashed border-navy-900 rounded-lg p-4 text-center space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-navy-900">
            Carimbo / Conferência do Estoquista
          </p>
          {sale.stampedCode ? (
            <div className="mt-2 inline-block border-2 border-navy-900 px-4 py-2 rounded-md bg-amber-50">
              <p className="text-xs font-bold text-navy-900">CONFERIDO &amp; SEPARADO</p>
              <p className="text-[11px] font-mono text-slate-700">{sale.stampedCode}</p>
              <p className="text-[11px] text-slate-600">{sale.separatedByName}</p>
            </div>
          ) : (
            <div className="h-16 flex items-center justify-center text-xs text-slate-400">
              Carimbar e assinar antes de encaminhar ao Caixa
            </div>
          )}
        </div>
        <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between text-xs">
          <p className="font-semibold text-navy-900">Encaminhamento ao Caixa</p>
          <p className="text-slate-600">
            Após separar e carimbar, entregue este documento no caixa para o cliente efetuar o pagamento ({formatBRL(sale.total)}).
          </p>
          <div className="border-t border-slate-300 pt-1 text-center text-slate-500 mt-4">
            Assinatura do Estoquista
          </div>
        </div>
      </div>
    </div>
  );
}

function NonFiscalDocument({ sale, store }: { sale: Sale; store: StoreSettings }) {
  return (
    <div className="space-y-3 text-xs font-mono">
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-1">
        <div className="inline-flex items-center justify-center bg-[#001432] rounded px-3 py-1.5 mb-1">
          <img
            src={store.logoDataUrl || OFFICIAL_LOGO_TRANSPARENT_URL}
            alt={store.storeName || 'Fase Certa Soluções Inteligentes'}
            className="h-10 w-auto max-w-[170px] object-contain"
            referrerPolicy="no-referrer"
          />
        </div>
        <p className="font-bold text-sm text-navy-900">{store.storeName}</p>
        {store.cnpj && <p>CNPJ: {store.cnpj}</p>}
        <p className="text-[11px]">{store.address}</p>
        <p className="text-[11px]">{store.phone}</p>
      </div>

      <div className="text-center border-b border-dashed border-slate-400 pb-2">
        <p className="font-bold">CUPOM NÃO FISCAL</p>
        <p>Recibo: {sale.nonFiscalReceiptNumber || sale.number}</p>
        <p>Data: {formatDateTime(sale.paidAt || sale.createdAt)}</p>
      </div>

      <div className="border-b border-dashed border-slate-400 pb-2 space-y-0.5">
        <p>Cliente: {sale.clientName}</p>
        {sale.clientDocument && <p>Doc: {sale.clientDocument}</p>}
        <p>Vendedor: {sale.sellerName || 'Balcão'}</p>
      </div>

      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-300">
            <th className="py-1">Item</th>
            <th className="py-1 text-right">Qtd</th>
            <th className="py-1 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item, idx) => (
            <tr key={idx}>
              <td className="py-1 pr-1">{item.name}</td>
              <td className="py-1 text-right tabular-nums">{item.qty}</td>
              <td className="py-1 text-right tabular-nums">{formatBRL(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="border-t border-dashed border-slate-400 pt-2 space-y-1">
        <div className="flex justify-between">
          <span>Subtotal:</span>
          <span>{formatBRL(sale.subtotal)}</span>
        </div>
        {sale.discount > 0 && (
          <div className="flex justify-between">
            <span>Desconto:</span>
            <span>- {formatBRL(sale.discount)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold text-sm">
          <span>TOTAL PAGO:</span>
          <span>{formatBRL(sale.total)}</span>
        </div>
        <div className="flex justify-between">
          <span>Forma Pagto:</span>
          <span>{sale.paymentMethod || 'Dinheiro'}</span>
        </div>
      </div>

      {store.pixKey && (
        <div className="border-t border-dashed border-slate-400 pt-2 text-center text-[11px]">
          <p>Chave Pix: {store.pixKey}</p>
        </div>
      )}

      <div className="text-center pt-2 text-[10px] text-slate-500">
        DOCUMENTO SEM VALOR FISCAL · SOLICITE SUA NF-e NO CAIXA
      </div>
    </div>
  );
}

function AdvanceReceiptDocument({ advance, store }: { advance: Advance; store: StoreSettings }) {
  return (
    <div className="space-y-6">
      <NavyTopHeader store={store} docTitle="Comprovante de Pagamento de Vale" docNumber={advance.receiptNumber} />

      <div className="border border-slate-300 rounded-lg p-6 space-y-4 text-sm leading-relaxed bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <span className="font-bold text-navy-900">RECIBO DE ADIANTAMENTO / VALE</span>
          <span className="font-mono font-bold text-lg text-navy-900 tabular-nums">
            {formatBRL(advance.amount)}
          </span>
        </div>

        <p className="text-slate-800">
          Eu, <strong className="text-navy-900">{advance.employeeName}</strong>, declaro ter recebido de{' '}
          <strong>{store.storeName}</strong> a importância de{' '}
          <strong className="font-mono">{formatBRL(advance.amount)}</strong> (
          <em>{valorPorExtenso(advance.amount)}</em>), referente a:{' '}
          <strong>{advance.reason}</strong>.
        </p>

        <p className="text-xs text-slate-600">
          Autorizo o desconto ou compensação deste adiantamento no acerto salarial ou fechamento correspondente, conforme política interna da empresa.
        </p>

        <div className="grid grid-cols-2 gap-4 text-xs text-slate-600 pt-2">
          <p>Data do Lançamento: <span className="font-mono">{formatDateTime(advance.createdAt)}</span></p>
          <p className="text-right">Responsável Financeiro: <span>{advance.paidByName || 'Financeiro'}</span></p>
        </div>
      </div>

      <div className="pt-12 grid grid-cols-1 sm:grid-cols-2 gap-10 text-center text-xs text-slate-700">
        <div>
          <div className="border-t border-slate-700 pt-2 font-semibold">
            {advance.employeeName}
          </div>
          <p className="text-slate-500">Assinatura do Colaborador</p>
        </div>
        <div>
          <div className="border-t border-slate-700 pt-2 font-semibold">
            {advance.paidByName || store.storeName}
          </div>
          <p className="text-slate-500">Assinatura do Financeiro / Empresa</p>
        </div>
      </div>
    </div>
  );
}

function FiscalDanfeDocument({ invoice, store }: { invoice: FiscalInvoice; store: StoreSettings }) {
  const titleMap = {
    NFE: 'DANFE — Nota Fiscal Eletrônica (Homologação)',
    NFSE: 'Espelho NFS-e — Nota Fiscal de Serviço (Homologação)',
    NFE_GERAL: 'DANFE — Nota Fiscal Geral Consolidada (Homologação)',
  };

  return (
    <div className="space-y-5">
      <NavyTopHeader store={store} docTitle={titleMap[invoice.docType]} docNumber={`Nº ${invoice.number} · Série ${invoice.series || '1'}`} />

      <div className="border border-slate-300 rounded-lg p-4 bg-amber-50/70 text-xs space-y-1">
        <p className="font-bold text-navy-900">
          Ambiente: {invoice.environment === 'homologacao' ? 'HOMOLOGAÇÃO (Sem validade fiscal na SEFAZ até envio via API)' : 'PRODUÇÃO'}
        </p>
        <p className="font-mono text-slate-800 break-all">
          <span className="font-semibold">Chave de Acesso:</span> {invoice.accessKey}
        </p>
        <p className="text-slate-700">
          <span className="font-semibold">Assinatura Digital A1:</span> {invoice.signedWithCertCN || 'Assinatura local'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 border border-slate-200 rounded-lg p-4 text-xs">
        <div>
          <p className="font-bold text-navy-900 mb-1">Destinatário / Tomador</p>
          <p className="font-semibold text-sm">{invoice.clientName}</p>
          <p className="font-mono text-slate-600">{invoice.clientDocument || 'CPF/CNPJ não informado'}</p>
        </div>
        <div className="text-right">
          <p className="font-bold text-navy-900 mb-1">Dados da Emissão</p>
          <p>Data/Hora: <span className="font-mono">{formatDateTime(invoice.createdAt)}</span></p>
          <p className="text-base font-mono font-bold text-navy-900 mt-1 tabular-nums">
            Valor Total: {formatBRL(invoice.totalValue)}
          </p>
        </div>
      </div>

      {invoice.status === 'cancelada' && (
        <div className="border border-red-300 bg-red-50 rounded-lg p-3 text-xs text-red-800">
          <strong>NOTA CANCELADA:</strong> {invoice.cancelReason || 'Cancelamento registrado pelo operador.'}
        </div>
      )}

      <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
        <p className="text-[11px] font-bold text-navy-900 uppercase mb-1">Prévia do XML Assinado</p>
        <pre className="text-[10px] font-mono text-slate-700 whitespace-pre-wrap break-all max-h-64 overflow-y-auto">
          {invoice.xmlContent}
        </pre>
      </div>
    </div>
  );
}

function ShoppingListDocument({
  items,
  store,
}: {
  items: Array<{
    sku: string;
    name: string;
    brandName?: string;
    supplierName?: string;
    stockQty: number;
    minStock: number;
    idealStock: number;
    suggestedBuy: number;
    costPrice: number;
  }>;
  store: StoreSettings;
}) {
  const totalEst = items.reduce((acc, i) => acc + i.suggestedBuy * i.costPrice, 0);
  return (
    <div className="space-y-5">
      <NavyTopHeader store={store} docTitle="Lista de Compra — Reposição de Estoque" docNumber={formatDateOnly(new Date())} />
      <table className="w-full text-left border-collapse border border-slate-300 text-xs">
        <thead>
          <tr className="bg-navy-900 text-white">
            <th className="py-2 px-3">Produto</th>
            <th className="py-2 px-3">Marca / Fornecedor</th>
            <th className="py-2 px-3 text-right">Atual</th>
            <th className="py-2 px-3 text-right">Mínimo</th>
            <th className="py-2 px-3 text-right">Comprar</th>
            <th className="py-2 px-3 text-right">Est. Custo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {items.map((item, idx) => (
            <tr key={idx}>
              <td className="py-2 px-3">
                <span className="font-semibold">{item.name}</span>
                <span className="block font-mono text-[10px] text-slate-500">{item.sku}</span>
              </td>
              <td className="py-2 px-3 text-slate-600">
                {[item.brandName, item.supplierName].filter(Boolean).join(' · ') || '—'}
              </td>
              <td className="py-2 px-3 text-right font-mono text-red-700 font-bold tabular-nums">{item.stockQty}</td>
              <td className="py-2 px-3 text-right font-mono tabular-nums">{item.minStock}</td>
              <td className="py-2 px-3 text-right font-mono font-bold text-navy-900 tabular-nums">{item.suggestedBuy}</td>
              <td className="py-2 px-3 text-right font-mono tabular-nums">{formatBRL(item.suggestedBuy * item.costPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex justify-end text-sm font-bold text-navy-900">
        Investimento Estimado de Reposição: <span className="ml-2 font-mono tabular-nums">{formatBRL(totalEst)}</span>
      </div>
    </div>
  );
}
