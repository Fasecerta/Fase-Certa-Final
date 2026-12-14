export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatDateTime(ts: unknown): string {
  if (!ts) return '—';
  let d: Date | null = null;
  if (ts instanceof Date) {
    d = ts;
  } else if (typeof ts === 'string') {
    d = new Date(ts);
  } else if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    d = (ts as { toDate: () => Date }).toDate();
  }
  if (!d || Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDateOnly(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ts)) {
    const [y, m, d] = ts.split('-');
    return `${d}/${m}/${y}`;
  }
  let d: Date | null = null;
  if (ts instanceof Date) d = ts;
  else if (typeof ts === 'string') d = new Date(ts);
  else if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    d = (ts as { toDate: () => Date }).toDate();
  }
  if (!d || Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR').format(d);
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonthPrefix(): string {
  return todayIsoDate().slice(0, 7);
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function generateSequenceNumber(prefix: string): string {
  const now = new Date();
  const stamp = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `${prefix}-${stamp}-${rand}`;
}

export function formatLocation(aisle?: string, shelf?: string, bin?: string): string {
  const parts = [
    aisle ? `Rua ${aisle}` : '',
    shelf ? `Prat. ${shelf}` : '',
    bin ? `Box ${bin}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Sem endereçamento';
}

export function valorPorExtenso(valor: number): string {
  if (!Number.isFinite(valor) || valor <= 0) return 'zero reais';
  const unidades = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
  const especiais = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const dezenas = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const centenas = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

  const convertGroup = (n: number): string => {
    if (n === 0) return '';
    if (n === 100) return 'cem';
    const c = Math.floor(n / 100);
    const d = Math.floor((n % 100) / 10);
    const u = n % 10;
    const parts: string[] = [];
    if (c > 0) parts.push(centenas[c]);
    if (d === 1) {
      parts.push(especiais[u]);
    } else {
      if (d > 1) parts.push(dezenas[d]);
      if (u > 0) parts.push(unidades[u]);
    }
    return parts.join(' e ');
  };

  const inteiro = Math.floor(valor);
  const centavos = Math.round((valor - inteiro) * 100);
  const milhares = Math.floor(inteiro / 1000);
  const resto = inteiro % 1000;

  const partes: string[] = [];
  if (milhares > 0) {
    partes.push(milhares === 1 ? 'mil' : `${convertGroup(milhares)} mil`);
  }
  if (resto > 0) {
    partes.push(convertGroup(resto));
  }
  let texto = partes.join(milhares > 0 && resto > 0 && resto < 100 ? ' e ' : ' ');
  if (inteiro > 0) {
    texto += inteiro === 1 ? ' real' : ' reais';
  }
  if (centavos > 0) {
    const centTexto = convertGroup(centavos) + (centavos === 1 ? ' centavo' : ' centavos');
    texto = texto ? `${texto} e ${centTexto}` : centTexto;
  }
  return texto || 'zero reais';
}

export async function compressImageFile(file: File, maxWidth = 360, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar imagem.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(mime, quality));
      };
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Erro ao ler arquivo.'));
    reader.readAsDataURL(file);
  });
}
