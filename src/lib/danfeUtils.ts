export interface DanfeParsedItem {
  code: string;
  name: string;
  ncm: string;
  csosn: string;
  cfop: string;
  unit: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface DanfeParsedXmlData {
  natOp?: string;
  tpAmb?: '1' | '2';
  nNF?: string;
  serie?: string;
  dhEmi?: string;
  modFrete?: string;
  emitName?: string;
  emitCnpj?: string;
  emitIe?: string;
  emitAddress?: string;
  destName?: string;
  destDoc?: string;
  destAddress?: string;
  destCity?: string;
  destState?: string;
  destZip?: string;
  destPhone?: string;
  vProd?: number;
  vDesc?: number;
  vFrete?: number;
  vNF?: number;
  infCpl?: string;
  items: DanfeParsedItem[];
}

const UF_IBGE_CODES: Record<string, string> = {
  RO: '11',
  AC: '12',
  AM: '13',
  RR: '14',
  PA: '15',
  AP: '16',
  TO: '17',
  MA: '21',
  PI: '22',
  CE: '23',
  RN: '24',
  PB: '25',
  PE: '26',
  AL: '27',
  SE: '28',
  BA: '29',
  MG: '31',
  ES: '32',
  RJ: '33',
  SP: '35',
  PR: '41',
  SC: '42',
  RS: '43',
  MS: '50',
  MT: '51',
  GO: '52',
  DF: '53',
};

export function getUfIbgeCode(uf?: string): string {
  const clean = (uf || 'GO').trim().toUpperCase();
  return UF_IBGE_CODES[clean] || '52';
}

export function computeMod11Dv(key43: string): string {
  let weight = 2;
  let sum = 0;
  for (let i = key43.length - 1; i >= 0; i -= 1) {
    sum += Number(key43[i] || '0') * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  const dv = rem === 0 || rem === 1 ? 0 : 11 - rem;
  return String(dv);
}

export function generateNfeAccessKey(params: {
  uf?: string;
  cnpj?: string;
  series?: string;
  number: string;
  date?: Date;
}): string {
  const dt = params.date || new Date();
  const cUF = getUfIbgeCode(params.uf);
  const yy = String(dt.getFullYear()).slice(-2);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const cnpj = (params.cnpj || '').replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const mod = '55';
  const serie = (params.series || '1').replace(/\D/g, '').padStart(3, '0').slice(-3);
  const nNF = params.number.replace(/\D/g, '').padStart(9, '0').slice(-9);
  const tpEmis = '1';
  const cNF = String(Math.floor(10000000 + Math.random() * 89999999));
  const key43 = `${cUF}${yy}${mm}${cnpj}${mod}${serie}${nNF}${tpEmis}${cNF}`;
  return `${key43}${computeMod11Dv(key43)}`;
}

export function formatAccessKey44(key: string): string {
  const clean = (key || '').replace(/\s+/g, '');
  return clean.replace(/(.{4})/g, '$1 ').trim();
}

export function formatNfeDisplayNumber(num: string): string {
  const digits = (num || '').replace(/\D/g, '');
  if (!digits) return num;
  const padded = digits.padStart(9, '0').slice(-9);
  return `${padded.slice(0, 3)}.${padded.slice(3, 6)}.${padded.slice(6, 9)}`;
}

export function formatCpfCnpjDisplay(doc?: string): string {
  const d = (doc || '').replace(/\D/g, '');
  if (d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
  }
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
  }
  return doc || '';
}

// Standard Code 128 patterns (indices 0..106)
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export function buildCode128Bars(rawKey: string): {
  totalWidth: number;
  bars: Array<{ x: number; width: number }>;
} {
  const digitsOnly = (rawKey || '').replace(/\D/g, '');
  const normalized = (digitsOnly.length >= 44 ? digitsOnly.slice(0, 44) : digitsOnly.padStart(44, '0'));

  const symbols: number[] = [105]; // Start Code C
  let checksum = 105;
  for (let i = 0; i < normalized.length; i += 2) {
    const val = Number(normalized.slice(i, i + 2));
    const position = i / 2 + 1;
    checksum += position * val;
    symbols.push(val);
  }
  symbols.push(checksum % 103);
  symbols.push(106); // Stop

  const bars: Array<{ x: number; width: number }> = [];
  let cursor = 0;
  for (const sym of symbols) {
    const pat = CODE128_PATTERNS[sym] || CODE128_PATTERNS[0];
    for (let j = 0; j < pat.length; j += 1) {
      const w = Number(pat[j]);
      if (j % 2 === 0) {
        bars.push({ x: cursor, width: w });
      }
      cursor += w;
    }
  }
  return { totalWidth: cursor, bars };
}

export function parseFiscalXmlForDanfe(xmlContent?: string): DanfeParsedXmlData {
  const empty: DanfeParsedXmlData = { items: [] };
  if (!xmlContent || typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return empty;
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlContent, 'application/xml');
    if (doc.querySelector('parsererror')) {
      return empty;
    }

    const textOf = (parent: Element | Document | null, tag: string): string => {
      if (!parent) return '';
      const el = parent.getElementsByTagName(tag)[0];
      return el?.textContent?.trim() || '';
    };

    const ide = doc.getElementsByTagName('ide')[0] || null;
    const emit = doc.getElementsByTagName('emit')[0] || null;
    const dest = doc.getElementsByTagName('dest')[0] || null;
    const enderEmit = emit ? emit.getElementsByTagName('enderEmit')[0] || null : null;
    const enderDest = dest ? dest.getElementsByTagName('enderDest')[0] || null : null;
    const icmsTot = doc.getElementsByTagName('ICMSTot')[0] || null;
    const transp = doc.getElementsByTagName('transp')[0] || null;
    const infAdic = doc.getElementsByTagName('infAdic')[0] || null;

    const detNodes = Array.from(doc.getElementsByTagName('det'));
    const items: DanfeParsedItem[] = detNodes.map((det, idx) => {
      const prod = det.getElementsByTagName('prod')[0] || det;
      const imposto = det.getElementsByTagName('imposto')[0] || null;
      const csosn =
        textOf(imposto, 'CSOSN') ||
        textOf(imposto, 'CST') ||
        '102';
      return {
        code: textOf(prod, 'cProd') || String(idx + 1),
        name: textOf(prod, 'xProd') || 'Item',
        ncm: textOf(prod, 'NCM') || '85369090',
        csosn,
        cfop: textOf(prod, 'CFOP') || '5102',
        unit: textOf(prod, 'uCom') || 'UN',
        qty: Number(textOf(prod, 'qCom') || 1) || 1,
        unitPrice: Number(textOf(prod, 'vUnCom') || 0) || 0,
        total: Number(textOf(prod, 'vProd') || 0) || 0,
      };
    });

    // Fallback for NFS-e XML
    if (items.length === 0) {
      const disc = textOf(doc, 'Discriminacao');
      const vServ = Number(textOf(doc, 'ValorServicos') || 0);
      if (disc || vServ > 0) {
        items.push({
          code: textOf(doc, 'Numero') || 'SERV',
          name: disc || 'Prestação de Serviços Técnicos',
          ncm: '—',
          csosn: 'ISS',
          cfop: '5933',
          unit: 'SV',
          qty: 1,
          unitPrice: vServ,
          total: vServ,
        });
      }
    }

    const emitLgr = textOf(enderEmit, 'xLgr');
    const emitBairro = textOf(enderEmit, 'xBairro');
    const emitMun = textOf(enderEmit, 'xMun');
    const emitUf = textOf(enderEmit, 'UF');
    const emitCep = textOf(enderEmit, 'CEP');
    const emitAddress = [emitLgr, emitBairro, emitMun && emitUf ? `${emitMun}/${emitUf}` : emitMun, emitCep]
      .filter(Boolean)
      .join(' - ');

    return {
      natOp: textOf(ide, 'natOp') || undefined,
      tpAmb: textOf(ide, 'tpAmb') === '1' ? '1' : textOf(ide, 'tpAmb') === '2' ? '2' : undefined,
      nNF: textOf(ide, 'nNF') || textOf(doc, 'Numero') || undefined,
      serie: textOf(ide, 'serie') || undefined,
      dhEmi: textOf(ide, 'dhEmi') || textOf(doc, 'DataEmissao') || undefined,
      modFrete: textOf(transp, 'modFrete') || undefined,
      emitName: textOf(emit, 'xNome') || textOf(doc, 'RazaoSocial') || undefined,
      emitCnpj: textOf(emit, 'CNPJ') || textOf(doc, 'Cnpj') || undefined,
      emitIe: textOf(emit, 'IE') || undefined,
      emitAddress: emitAddress || undefined,
      destName: textOf(dest, 'xNome') || undefined,
      destDoc: textOf(dest, 'CNPJ') || textOf(dest, 'CPF') || textOf(dest, 'CNPJ_CPF') || undefined,
      destAddress: textOf(enderDest, 'xLgr') || undefined,
      destCity: textOf(enderDest, 'xMun') || undefined,
      destState: textOf(enderDest, 'UF') || undefined,
      destZip: textOf(enderDest, 'CEP') || undefined,
      destPhone: textOf(enderDest, 'fone') || undefined,
      vProd: Number(textOf(icmsTot, 'vProd') || 0) || undefined,
      vDesc: Number(textOf(icmsTot, 'vDesc') || 0) || undefined,
      vFrete: Number(textOf(icmsTot, 'vFrete') || 0) || undefined,
      vNF: Number(textOf(icmsTot, 'vNF') || 0) || undefined,
      infCpl: textOf(infAdic, 'infCpl') || undefined,
      items,
    };
  } catch {
    return empty;
  }
}
