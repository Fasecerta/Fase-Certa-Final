import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Lightbulb,
  MapPin,
  Minus,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  Sliders,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { FaseCertaLogo } from '../components/FaseCertaLogo';
import { useAuth } from '../context/AuthContext';
import { formatBRL } from '../lib/format';
import { STORE_NICHES } from '../types/erp';

const HERO_IMG = '/src/assets/images/fase_certa_hero_automacao_1797257569196.jpg';
const LUSTRES_IMG = '/src/assets/images/fase_certa_lustres_led_1797257570487.jpg';
const SWITCH_IMG = '/src/assets/images/fase_certa_interruptores_1797257570338.jpg';
const POOL_IMG = '/src/assets/images/fase_certa_piscina_area_1797257570619.jpg';

const WHATSAPP_PHONE = '5562993977777';

interface PublicCatalogProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  imageUrl: string;
  brandName: string;
  unit: string;
  salePrice: number;
  stockQty: number;
}

interface PublicStoreInfo {
  storeName: string;
  tradeName: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  logoDataUrl: string;
  pixKey: string;
}

interface CartEntry {
  product: PublicCatalogProduct;
  qty: number;
}

interface ActiveOrderReceipt {
  id: string;
  orderNumber: string;
  status: string;
  provider: string;
  method: string;
  grossAmount: number;
  checkoutUrl?: string;
  pixQrCode?: string;
  pixQrCodeBase64?: string;
  receiptUrl?: string;
  paidAt?: string;
  gatewayNotice?: string;
  items: Array<{ name: string; qty: number; unitPrice: number; total: number }>;
}

const SCENE_PRESETS = [
  {
    id: 'chegada',
    label: 'Chegada em Casa',
    title: 'Cena 01 · Chegada Segura e Acolhedora',
    summary:
      'Ao abrir o portão ou destravar a fechadura digital, o hall acende em 3000K dimerizado a 60%, a garagem ilumina por 5 minutos e o ar-condicionado liga automaticamente.',
    circuits: [
      { name: 'Perfil LED Hall 3000K', state: '60% Dimerizado' },
      { name: 'Arandela Fachada', state: 'Ligada (Temporizador)' },
      { name: 'Cortina Sala', state: 'Aberta 100%' },
    ],
  },
  {
    id: 'cinema',
    label: 'Modo Cinema',
    title: 'Cena 02 · Conforto Visual sem Reflexo',
    summary:
      'Um toque no interruptor inteligente apaga os lustres principais, reduz as fitas de LED da sanca para 20% em branco quente e fecha as persianas motorizadas.',
    circuits: [
      { name: 'Lustre Central Sala', state: 'Desligado' },
      { name: 'Fita LED Sanca 3000K', state: '20% Suave' },
      { name: 'Persiana Motorizada', state: 'Fechada' },
    ],
  },
  {
    id: 'piscina',
    label: 'Piscina & Gourmet',
    title: 'Cena 03 · Área Externa Pronta para Receber',
    summary:
      'Acionamento integrado pelo app ou voz dos refletores subaquáticos da piscina, cascata, arandelas do muro e iluminação linear da ilha gourmet.',
    circuits: [
      { name: 'LED Subaquático Piscina', state: 'Ligado (Azul)' },
      { name: 'Bomba Cascata', state: 'Ativa' },
      { name: 'Pendente Ilha Gourmet', state: '80% Quente' },
    ],
  },
  {
    id: 'boanoite',
    label: 'Boa Noite Geral',
    title: 'Cena 04 · Desligamento Total em Um Comando',
    summary:
      'Desliga toda a iluminação social, área externa e tomadas não essenciais, mantendo apenas sensores de presença ativos nos corredores com luz baixa.',
    circuits: [
      { name: 'Circuitos Sociais', state: 'Desligados' },
      { name: 'Sensor Corredor', state: 'Modo Noturno 15%' },
      { name: 'Monitoramento Tomadas', state: 'Stand-by Seguro' },
    ],
  },
];

function NicheVisualCardImage({
  src,
  alt,
  fallbackTitle,
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#0B1F3A] via-[#0C0E13] to-[#000000] p-6 text-center">
        <Zap className="w-7 h-7 text-[#F5B800]" aria-hidden="true" />
        <span className="font-display text-xs font-semibold text-slate-200">{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

function getFallbackImageForCategory(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('lustre')) return LUSTRES_IMG;
  if (c.includes('interruptor')) return SWITCH_IMG;
  if (c.includes('módulo') || c.includes('modulo')) return POOL_IMG;
  if (c.includes('luminária') || c.includes('luminaria')) return HERO_IMG;
  return SWITCH_IMG;
}

export function LandingPage() {
  const { isAuthenticated, staffProfile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [storeInfo, setStoreInfo] = useState<PublicStoreInfo>({
    storeName: 'Fase Certa Soluções Inteligentes',
    tradeName: 'Fase Certa',
    phone: '(62) 99397-7777',
    address: 'Rua GO-040, Qd. 70, Lt. 49, Sala 2 — Setor Garavelo B',
    city: 'Aparecida de Goiânia',
    state: 'GO',
    logoDataUrl: '',
    pixKey: '',
  });
  const [catalog, setCatalog] = useState<PublicCatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [selectedNiche, setSelectedNiche] = useState<string>('Todos');
  const [searchTerm, setSearchTerm] = useState('');

  // Quick WhatsApp Quote form
  const [leadName, setLeadName] = useState('');
  const [leadInterest, setLeadInterest] = useState(
    'Iluminação Decorativa (Lustres, Perfis de LED, Spots)'
  );
  const [leadCity, setLeadCity] = useState('');

  // Interactive Scene Simulator
  const [activeSceneId, setActiveSceneId] = useState(SCENE_PRESETS[0].id);

  // Cart & Checkout Drawer
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [deliveryType, setDeliveryType] = useState<'retirada' | 'entrega'>('retirada');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [checkoutProvider, setCheckoutProvider] = useState<'mercadopago' | 'infinitepay'>(
    'mercadopago'
  );
  const [checkoutMethod, setCheckoutMethod] = useState<'pix' | 'checkout_web'>('pix');
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [activeOrder, setActiveOrder] = useState<ActiveOrderReceipt | null>(null);
  const [copiedPix, setCopiedPix] = useState(false);

  const loadCatalog = useCallback(async () => {
    try {
      const resp = await fetch('/api/store/catalog', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        store?: PublicStoreInfo;
        products?: PublicCatalogProduct[];
      };
      if (data.store) setStoreInfo(data.store);
      if (Array.isArray(data.products)) setCatalog(data.products);
    } catch {
      // keep existing catalog if offline
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  // Handle return URL (?pedido=pay_...) from Mercado Pago or InfinitePay
  useEffect(() => {
    const orderId = searchParams.get('pedido');
    if (!orderId) return;
    setDrawerOpen(true);
    fetch(`/api/store/orders/${encodeURIComponent(orderId)}/status?refresh=1`, {
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { order?: ActiveOrderReceipt } | null) => {
        if (data?.order) {
          setActiveOrder(data.order);
          if (data.order.status === 'aprovado') {
            setCart([]);
            void loadCatalog();
          }
        }
      })
      .catch(() => {
        // ignore transient lookup error
      });
  }, [searchParams, loadCatalog]);

  // Poll pending order status while receipt modal/drawer is open
  useEffect(() => {
    if (!activeOrder || activeOrder.status !== 'pendente') return;
    const timer = setInterval(async () => {
      try {
        const resp = await fetch(
          `/api/store/orders/${encodeURIComponent(activeOrder.id)}/status?refresh=1`,
          { cache: 'no-store' }
        );
        if (!resp.ok) return;
        const json = (await resp.json()) as { order?: ActiveOrderReceipt };
        if (json.order) {
          setActiveOrder((prev) =>
            prev
              ? { ...json.order!, gatewayNotice: prev.gatewayNotice }
              : json.order!
          );
          if (json.order.status === 'aprovado') {
            setCart([]);
            void loadCatalog();
          }
        }
      } catch {
        // ignore transient polling error
      }
    }, 4500);
    return () => clearInterval(timer);
  }, [activeOrder, loadCatalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return catalog.filter((item) => {
      if (selectedNiche !== 'Todos' && item.category !== selectedNiche) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, selectedNiche, searchTerm]);

  const cartCount = useMemo(() => cart.reduce((acc, item) => acc + item.qty, 0), [cart]);
  const cartSubtotal = useMemo(
    () => cart.reduce((acc, item) => acc + item.product.salePrice * item.qty, 0),
    [cart]
  );

  const addToCart = (product: PublicCatalogProduct) => {
    if (product.stockQty <= 0) return;
    setActiveOrder(null);
    setCheckoutError('');
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        if (existing.qty >= product.stockQty) return prev;
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, qty: c.qty + 1 } : c
        );
      }
      return [...prev, { product, qty: 1 }];
    });
    setDrawerOpen(true);
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.id !== productId) return c;
          const nextQty = Math.min(c.product.stockQty, c.qty + delta);
          return { ...c, qty: nextQty };
        })
        .filter((c) => c.qty > 0)
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((c) => c.product.id !== productId));
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutError('');
    if (cart.length === 0) {
      setCheckoutError('Seu carrinho está vazio.');
      return;
    }
    if (customerName.trim().length < 2 || customerPhone.trim().length < 8) {
      setCheckoutError('Informe seu nome completo e telefone/WhatsApp.');
      return;
    }
    if (deliveryType === 'entrega' && deliveryAddress.trim().length < 5) {
      setCheckoutError('Informe o endereço completo para entrega.');
      return;
    }

    setCheckoutSubmitting(true);
    try {
      const resp = await fetch('/api/store/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerDocument: customerDocument.trim(),
          deliveryType,
          deliveryAddress: deliveryAddress.trim(),
          provider: checkoutProvider,
          method: checkoutProvider === 'infinitepay' ? 'checkout_web' : checkoutMethod,
          installments: 1,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        transaction?: ActiveOrderReceipt;
        gatewayNotice?: string;
      };
      if (!resp.ok || !data.transaction) {
        throw new Error(data.error || 'Não foi possível iniciar o pagamento.');
      }
      setActiveOrder({
        ...data.transaction,
        gatewayNotice: data.gatewayNotice,
      });
    } catch (err) {
      setCheckoutError(
        err instanceof Error ? err.message : 'Erro ao processar checkout online.'
      );
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handleWhatsAppLead = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = `Olá, Fase Certa! Meu nome é ${leadName.trim() || 'Cliente do Site'}${leadCity.trim() ? ` (${leadCity.trim()})` : ''}.\nGostaria de consultar disponibilidade e valores para:\n• ${leadInterest}`;
    window.open(
      `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(msg)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handleJumpToNiche = (niche: string) => {
    setSelectedNiche(niche);
    const el = document.getElementById('catalogo');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const activeScene = SCENE_PRESETS.find((s) => s.id === activeSceneId) || SCENE_PRESETS[0];
  const primaryErpLabel = isAuthenticated && staffProfile ? 'Abrir ERP' : 'Acessar ERP';

  return (
    <div className="min-h-screen bg-[#000000] text-white flex flex-col">
      {/* Top Bar Contract: 3 zonas limpas */}
      <header className="sticky top-0 z-40 h-16 bg-[#000000]/95 backdrop-blur border-b border-[#1E232E]">
        <div className="max-w-6xl mx-auto h-full px-6 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5B800] rounded shrink-0"
          >
            <FaseCertaLogo
              variant="dark"
              size="sm"
              customLogoUrl={storeInfo.logoDataUrl}
            />
          </Link>

          <nav
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#B0B8C5]"
          >
            <a
              href="#solucoes"
              className="hover:text-[#F5B800] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Soluções
            </a>
            <a
              href="#catalogo"
              className="hover:text-[#F5B800] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Catálogo
            </a>
            <a
              href="#simulador"
              className="hover:text-[#F5B800] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Simulador
            </a>
            <a
              href="#contato"
              className="hover:text-[#F5B800] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Contato
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <Link
              to="/dashboard"
              className="px-4 py-2 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {primaryErpLabel}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Principal Fase Certa */}
        <section className="relative bg-[#000000] border-b border-[#1E232E] overflow-hidden">
          <div className="absolute inset-0 opacity-25 pointer-events-none">
            <NicheVisualCardImage
              src={HERO_IMG}
              alt="Ambiente residencial automatizado com iluminação LED e interruptores inteligentes"
              fallbackTitle="Fase Certa Soluções Inteligentes"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#000000] via-[#000000]/90 to-[#000000]/70" />
          </div>

          <div className="relative max-w-6xl mx-auto px-6 py-14 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
                <FaseCertaLogo
                  variant="dark"
                  size="lg"
                  customLogoUrl={storeInfo.logoDataUrl}
                  className="self-start"
                />

                <p className="text-xs font-medium text-[#84C5FF]">
                  Loja Física no Setor Garavelo B · Aparecida de Goiânia - GO · Venda Online &amp; Instalação
                </p>

                <h1 className="font-display font-bold tracking-tight text-white leading-[1.08] text-[clamp(2.25rem,4vw,3.5rem)]">
                  Transforme seu imóvel com{' '}
                  <span className="text-[#F5B800]">iluminação decorativa</span> e automação inteligente.
                </h1>

                <p className="text-[15px] leading-relaxed text-[#B0B8C5] max-w-prose">
                  Lustres, perfis de LED, interruptores inteligentes, módulos de automação e projetos
                  elétricos completos. Consulte o saldo real do nosso estoque, compre online via Pix
                  ou cartão e acompanhe sua entrega ou retirada na loja.
                </p>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <a
                    href="#catalogo"
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Ver Catálogo &amp; Comprar</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>

                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#0B5EA8] hover:bg-[#1D7FD6] text-white text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                  >
                    <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                    <span className="tabular-nums">Sacola ({cartCount})</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-[#B0B8C5]">
                  <span>Showroom Setor Garavelo B</span>
                  <span aria-hidden="true">·</span>
                  <span>Venda + Instalação com Garantia</span>
                  <span aria-hidden="true">·</span>
                  <span>Alexa &amp; Google Home</span>
                </div>
              </div>

              {/* Card Lateral de Orçamento Rápido / Lista de Obra */}
              <div className="lg:col-span-5 flex flex-col justify-center">
                <form
                  onSubmit={handleWhatsAppLead}
                  className="bg-[#0C0E13]/95 border border-[#1E232E] rounded-xl p-6 space-y-4"
                >
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      Orçamento Rápido de Obra &amp; Projeto
                    </h2>
                    <p className="text-xs text-[#B0B8C5] mt-1">
                      Envie sua lista ou solicite consultoria técnica direto para o WhatsApp da loja.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#B0B8C5] mb-1">
                      Seu Nome
                    </label>
                    <input
                      type="text"
                      required
                      value={leadName}
                      onChange={(e) => setLeadName(e.target.value)}
                      placeholder="Ex: Carlos Eduardo"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#000000] border border-[#1E232E] text-white text-sm focus:outline-none focus:border-[#F5B800]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#B0B8C5] mb-1">
                      O que você procura?
                    </label>
                    <select
                      value={leadInterest}
                      onChange={(e) => setLeadInterest(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg bg-[#000000] border border-[#1E232E] text-white text-sm focus:outline-none focus:border-[#F5B800]"
                    >
                      <option value="Iluminação Decorativa (Lustres, Perfis de LED, Spots)">
                        Iluminação Decorativa (Lustres e Perfis LED)
                      </option>
                      <option value="Interruptores Inteligentes e Automação Residencial">
                        Interruptores Inteligentes e Automação
                      </option>
                      <option value="Automação de Piscina, Cascata e Área Externa">
                        Automação de Piscina, Cascata e Jardim
                      </option>
                      <option value="Lista de Materiais Elétricos / Orçamento de Obra">
                        Lista de Materiais Elétricos / Obra
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#B0B8C5] mb-1">
                      Cidade / Condomínio (opcional)
                    </label>
                    <input
                      type="text"
                      value={leadCity}
                      onChange={(e) => setLeadCity(e.target.value)}
                      placeholder="Ex: Aparecida de Goiânia / Goiânia"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#000000] border border-[#1E232E] text-white text-sm focus:outline-none focus:border-[#F5B800]"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-3 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-black font-bold text-sm transition-colors whitespace-nowrap"
                  >
                    Chamar Consultor no WhatsApp
                  </button>
                </form>
              </div>
            </div>

            {/* Faixa de Diferenciais Reais */}
            <div className="mt-12 pt-8 border-t border-[#1E232E] grid grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <p className="font-mono tabular-nums text-xl font-bold text-[#F5B800]">Pix &amp; Cartão</p>
                <p className="text-xs text-[#B0B8C5] mt-1">Mercado Pago &amp; InfinitePay</p>
              </div>
              <div>
                <p className="font-mono tabular-nums text-xl font-bold text-[#F5B800]">Tempo Real</p>
                <p className="text-xs text-[#B0B8C5] mt-1">Saldo conectado ao estoque</p>
              </div>
              <div>
                <p className="font-mono tabular-nums text-xl font-bold text-[#F5B800]">2% Parceiros</p>
                <p className="text-xs text-[#B0B8C5] mt-1">Eletricistas e arquitetos</p>
              </div>
              <div>
                <p className="font-mono tabular-nums text-xl font-bold text-[#F5B800]">Garavelo B</p>
                <p className="text-xs text-[#B0B8C5] mt-1">Retirada na loja ou entrega</p>
              </div>
            </div>
          </div>
        </section>

        {/* Nichos e Soluções Principais */}
        <section id="solucoes" className="bg-[#0C0E13] py-16 lg:py-20 border-b border-[#1E232E]">
          <div className="max-w-6xl mx-auto px-6">
            <div className="max-w-2xl space-y-2 mb-10">
              <p className="text-xs font-semibold text-[#1D7FD6]">Nossos Nichos de Atuação</p>
              <h2 className="font-display text-3xl font-bold tracking-tight text-white">
                Do projeto luminotécnico à automação completa.
              </h2>
              <p className="text-sm text-[#B0B8C5]">
                Selecione uma linha abaixo para filtrar os itens disponíveis para compra imediata no catálogo.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <article className="bg-[#000000] border border-[#1E232E] rounded-xl overflow-hidden flex flex-col">
                <div className="aspect-[4/3] bg-[#141821]">
                  <NicheVisualCardImage
                    src={LUSTRES_IMG}
                    alt="Lustre pendente linear e iluminação em perfil de LED 3000K"
                    fallbackTitle="Lustres & Perfis de LED"
                  />
                </div>
                <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-[#F5B800]">
                      01. Lustres &amp; Iluminação Decorativa
                    </h3>
                    <p className="text-sm text-[#B0B8C5] leading-relaxed">
                      Pendentes de cristal, perfis de LED embutir e sobrepor 3000K/4000K, arandelas
                      e spots direcionáveis para salas, ilhas gourmet e fachadas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleJumpToNiche('Lustres')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D7FD6] hover:text-[#F5B800] transition-colors self-start"
                  >
                    <span>Filtrar Lustres e Luminárias</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>

              <article className="bg-[#000000] border border-[#1E232E] rounded-xl overflow-hidden flex flex-col">
                <div className="aspect-[4/3] bg-[#141821]">
                  <NicheVisualCardImage
                    src={SWITCH_IMG}
                    alt="Interruptor inteligente touch em vidro temperado preto e módulo Zigbee"
                    fallbackTitle="Interruptores Inteligentes"
                  />
                </div>
                <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-[#F5B800]">
                      02. Interruptores Inteligentes &amp; Zigbee
                    </h3>
                    <p className="text-sm text-[#B0B8C5] leading-relaxed">
                      Painéis em vidro temperado 1 a 4 teclas, dimmers inteligentes e mini módulos
                      para automatizar pontos existentes sem quebrar paredes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleJumpToNiche('Interruptores Inteligentes')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D7FD6] hover:text-[#F5B800] transition-colors self-start"
                  >
                    <span>Filtrar Interruptores Smart</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>

              <article className="bg-[#000000] border border-[#1E232E] rounded-xl overflow-hidden flex flex-col">
                <div className="aspect-[4/3] bg-[#141821]">
                  <NicheVisualCardImage
                    src={POOL_IMG}
                    alt="Área gourmet e piscina iluminada à noite com automação externa"
                    fallbackTitle="Automação de Piscina & Externa"
                  />
                </div>
                <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-[#F5B800]">
                      03. Módulos de Automação &amp; Piscina
                    </h3>
                    <p className="text-sm text-[#B0B8C5] leading-relaxed">
                      Controle remoto por voz ou aplicativo para piscina, cascata, jardim,
                      cortinas motorizadas, sensores de presença e fechaduras digitais.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleJumpToNiche('Módulos de Automação')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D7FD6] hover:text-[#F5B800] transition-colors self-start"
                  >
                    <span>Filtrar Módulos de Automação</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Catálogo Online com Saldo Real e Compra Direta */}
        <section id="catalogo" className="bg-[#000000] py-16 lg:py-20 border-b border-[#1E232E]">
          <div className="max-w-6xl mx-auto px-6 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-semibold text-[#1D7FD6]">Loja Online · Estoque ao Vivo</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-white">
                  Catálogo de Produtos com Pagamento Online
                </h2>
                <p className="text-sm text-[#B0B8C5]">
                  Escolha os itens desejados e finalize pelo Mercado Pago (Pix ou Cartão) ou
                  InfinitePay com atualização imediata do estoque.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#B0B8C5] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar produto ou SKU..."
                    className="pl-9 pr-3 py-2 rounded-lg bg-[#0C0E13] border border-[#1E232E] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#F5B800] w-60"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black font-bold text-xs whitespace-nowrap shrink-0"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span className="tabular-nums">
                    Sacola ({cartCount}) · {formatBRL(cartSubtotal)}
                  </span>
                </button>
              </div>
            </div>

            {/* Filtros por Nicho */}
            <div
              role="tablist"
              aria-label="Filtrar catálogo por categoria"
              className="flex flex-wrap gap-2"
            >
              {['Todos', ...STORE_NICHES].map((niche) => {
                const active = selectedNiche === niche;
                return (
                  <button
                    key={niche}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedNiche(niche)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#F5B800] text-black'
                        : 'bg-[#0C0E13] border border-[#1E232E] text-[#B0B8C5] hover:text-white hover:border-[#0B5EA8]'
                    }`}
                  >
                    {niche}
                  </button>
                );
              })}
            </div>

            {loadingCatalog ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((s) => (
                  <div
                    key={s}
                    className="h-80 rounded-xl bg-[#0C0E13] border border-[#1E232E] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="bg-[#0C0E13] border border-[#1E232E] rounded-xl p-10 text-center space-y-3">
                <Lightbulb className="w-8 h-8 text-[#F5B800] mx-auto" />
                <p className="text-sm font-semibold text-white">
                  Nenhum produto encontrado para este filtro.
                </p>
                <p className="text-xs text-[#B0B8C5]">
                  Altere o filtro acima ou consulte nossa equipe pelo WhatsApp para listas personalizadas.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNiche('Todos');
                    setSearchTerm('');
                  }}
                  className="px-4 py-2 rounded-lg bg-[#0B5EA8] text-white text-xs font-bold"
                >
                  Mostrar Todos os Produtos
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredCatalog.map((item) => {
                  const inCart = cart.find((c) => c.product.id === item.id);
                  const outOfStock = item.stockQty <= 0;
                  const cardImg = item.imageUrl || getFallbackImageForCategory(item.category);
                  return (
                    <article
                      key={item.id}
                      className="bg-[#0C0E13] border border-[#1E232E] hover:border-[#1D7FD6] rounded-xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5"
                    >
                      <div className="aspect-[4/3] bg-[#141821]">
                        <NicheVisualCardImage
                          src={cardImg}
                          alt={item.name}
                          fallbackTitle={item.category}
                        />
                      </div>

                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-xs text-[#84C5FF]">
                            <span>{item.category}</span>
                            {item.brandName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#B0B8C5]">{item.brandName}</span>
                              </>
                            )}
                          </div>

                          <h3 className="font-display text-base font-bold text-white leading-snug">
                            {item.name}
                          </h3>

                          {item.description && (
                            <p className="text-xs text-[#B0B8C5] leading-relaxed line-clamp-2">
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="pt-3 border-t border-[#1E232E] space-y-3">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-mono tabular-nums text-lg font-bold text-[#F5B800]">
                              {formatBRL(item.salePrice)}
                            </span>
                            <span
                              className={`font-mono tabular-nums text-xs ${
                                outOfStock ? 'text-rose-400' : 'text-emerald-400'
                              }`}
                            >
                              {outOfStock
                                ? 'Sob consulta'
                                : `${item.stockQty} ${item.unit} em estoque`}
                            </span>
                          </div>

                          {outOfStock ? (
                            <a
                              href={`https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(
                                `Olá, Fase Certa! Gostaria de consultar previsão de reposição para: ${item.name} (${item.sku}).`
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-4 rounded-lg bg-[#141821] hover:bg-[#1E232E] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                            >
                              Consultar Reposição
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => addToCart(item)}
                              className="w-full py-2.5 px-4 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                            >
                              <ShoppingBag className="w-4 h-4" />
                              <span>
                                {inCart
                                  ? `Adicionar Mais (${inCart.qty} na sacola)`
                                  : 'Adicionar à Sacola'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Simulador Interativo de Cenas */}
        <section id="simulador" className="bg-[#0C0E13] py-16 lg:py-20 border-b border-[#1E232E]">
          <div className="max-w-6xl mx-auto px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center bg-[#000000] border border-[#1E232E] rounded-xl p-6 lg:p-8">
              <div className="lg:col-span-5 space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#1D7FD6] flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                    Simulador de Automação Residencial
                  </p>
                  <h2 className="font-display text-2xl font-bold text-white">
                    Teste como sua casa responde em um toque.
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                  {SCENE_PRESETS.map((scene) => {
                    const active = scene.id === activeSceneId;
                    return (
                      <button
                        key={scene.id}
                        type="button"
                        onClick={() => setActiveSceneId(scene.id)}
                        className={`px-4 py-3 rounded-lg text-left text-xs font-bold border transition-colors ${
                          active
                            ? 'bg-[#0B5EA8]/20 border-[#F5B800] text-[#F5B800]'
                            : 'bg-[#0C0E13] border-[#1E232E] text-white hover:border-[#0B5EA8]'
                        }`}
                      >
                        {scene.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-7 bg-[#0C0E13] border border-[#0B5EA8]/50 rounded-xl p-6 space-y-5">
                <div className="space-y-2">
                  <h3 className="font-display text-xl font-bold text-white">{activeScene.title}</h3>
                  <p className="text-sm text-[#B0B8C5] leading-relaxed">{activeScene.summary}</p>
                </div>

                <div className="divide-y divide-[#1E232E] border-t border-[#1E232E]">
                  {activeScene.circuits.map((circuit) => (
                    <div
                      key={circuit.name}
                      className="py-3 flex items-center justify-between gap-4 text-xs"
                    >
                      <span className="font-semibold text-white">{circuit.name}</span>
                      <span className="font-mono text-[#F5B800]">{circuit.state}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Localização, Contato e Programa de Parceiros */}
        <section id="contato" className="bg-[#000000] py-16">
          <div className="max-w-6xl mx-auto px-6 space-y-8">
            <div className="space-y-2">
              <h2 className="font-display text-2xl lg:text-3xl font-bold text-white">
                Visite Nossa Loja Física em Aparecida de Goiânia
              </h2>
              <p className="text-sm text-[#B0B8C5]">
                Atendimento presencial, retirada rápida e projetos para toda a região metropolitana de Goiânia.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-[#0C0E13] border border-[#1E232E] rounded-xl p-6 space-y-2">
                <p className="text-xs font-bold text-[#F5B800] flex items-center gap-1.5">
                  <MapPin className="w-4 h-4" aria-hidden="true" />
                  Endereço do Showroom
                </p>
                <p className="text-sm text-[#B0B8C5] leading-relaxed">
                  {storeInfo.address} — {storeInfo.city}/{storeInfo.state}
                </p>
              </div>

              <div className="bg-[#0C0E13] border border-[#1E232E] rounded-xl p-6 space-y-2">
                <p className="text-xs font-bold text-[#F5B800] flex items-center gap-1.5">
                  <Phone className="w-4 h-4" aria-hidden="true" />
                  WhatsApp &amp; Consultoria Técnica
                </p>
                <p className="text-sm text-[#B0B8C5] leading-relaxed">
                  {storeInfo.phone} — Consulta de estoque, lista de obra, instalação e programa de parceiros (2%).
                </p>
              </div>

              <div className="bg-[#0C0E13] border border-[#1E232E] rounded-xl p-6 flex flex-col justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#F5B800]">Acesso Interno da Equipe</p>
                  <p className="text-sm text-[#B0B8C5]">
                    Controle de estoque, caixa, gateways InfinitePay/Mercado Pago e fiscal.
                  </p>
                </div>
                <Link
                  to="/dashboard"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0B5EA8] hover:bg-[#1D7FD6] text-white text-xs font-bold transition-colors"
                >
                  <span>{primaryErpLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer Discreto */}
      <footer className="bg-[#05070B] border-t border-[#1E232E] text-[#B0B8C5] pb-20 sm:pb-8">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-4">
            <FaseCertaLogo
              variant="dark"
              size="sm"
              customLogoUrl={storeInfo.logoDataUrl}
            />
            <div>
              <p className="font-display font-bold text-sm text-white">
                Fase Certa Soluções Inteligentes
              </p>
              <p className="mt-0.5">
                © 2026 Fase Certa · {storeInfo.address} · {storeInfo.city}/{storeInfo.state}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#solucoes" className="hover:text-white transition-colors">
              Soluções
            </a>
            <a href="#catalogo" className="hover:text-white transition-colors">
              Catálogo
            </a>
            <a href="#simulador" className="hover:text-white transition-colors">
              Simulador
            </a>
            <Link to="/dashboard" className="text-[#F5B800] hover:text-[#FFD000] font-semibold">
              Painel ERP
            </Link>
          </div>
        </div>
      </footer>

      {/* Barra Discreta Mobile quando há itens na sacola (<= 15% viewport) */}
      {cartCount > 0 && !drawerOpen && (
        <div className="fixed bottom-3 right-3 left-3 sm:left-auto sm:w-auto z-30">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#F5B800] hover:bg-[#FFD000] text-black font-bold text-xs flex items-center justify-center gap-2.5 shadow-xl"
          >
            <ShoppingBag className="w-4 h-4" />
            <span className="tabular-nums">
              Finalizar Sacola ({cartCount}) · {formatBRL(cartSubtotal)}
            </span>
          </button>
        </div>
      )}

      {/* Slide-Over Sacola & Checkout Integrado (Mercado Pago + InfinitePay) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-full max-w-lg bg-[#0C0E13] border-l border-[#1E232E] text-white h-full flex flex-col">
            <div className="px-6 py-4 border-b border-[#1E232E] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <FaseCertaLogo
                  variant="dark"
                  size="xs"
                  customLogoUrl={storeInfo.logoDataUrl}
                  className="hidden sm:inline-flex"
                />
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-white truncate">
                    {activeOrder ? `Pedido ${activeOrder.orderNumber}` : 'Sacola & Checkout Online'}
                  </h2>
                  <p className="text-xs text-[#B0B8C5] truncate">
                    {activeOrder
                      ? 'Acompanhamento de pagamento e baixa em tempo real'
                      : 'Pague online com Mercado Pago ou InfinitePay'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  if (searchParams.has('pedido')) {
                    searchParams.delete('pedido');
                    searchParams.delete('pagamento');
                    setSearchParams(searchParams, { replace: true });
                  }
                }}
                aria-label="Fechar sacola"
                className="p-2 rounded-lg text-[#B0B8C5] hover:text-white hover:bg-[#141821]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {activeOrder ? (
                <div className="space-y-5">
                  <div
                    className={`p-4 rounded-xl border ${
                      activeOrder.status === 'aprovado'
                        ? 'bg-emerald-950/50 border-emerald-500/40'
                        : 'bg-[#141821] border-[#1E232E]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-bold text-[#F5B800]">
                        {activeOrder.provider === 'infinitepay' ? 'InfinitePay' : 'Mercado Pago'} ·{' '}
                        {activeOrder.method.toUpperCase()}
                      </span>
                      <span
                        className={`text-xs font-bold inline-flex items-center gap-1 ${
                          activeOrder.status === 'aprovado'
                            ? 'text-emerald-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {activeOrder.status === 'aprovado' ? (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            Pagamento Confirmado
                          </>
                        ) : (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            Aguardando Pagamento
                          </>
                        )}
                      </span>
                    </div>

                    <p className="font-mono tabular-nums text-2xl font-bold text-white mt-2">
                      {formatBRL(activeOrder.grossAmount)}
                    </p>
                  </div>

                  {activeOrder.gatewayNotice && activeOrder.status !== 'aprovado' && (
                    <div className="p-3.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200 leading-relaxed">
                      {activeOrder.gatewayNotice}
                    </div>
                  )}

                  {activeOrder.pixQrCodeBase64 && activeOrder.status === 'pendente' && (
                    <div className="bg-white text-slate-900 rounded-xl p-5 flex flex-col items-center gap-3">
                      <img
                        src={`data:image/png;base64,${activeOrder.pixQrCodeBase64}`}
                        alt="QR Code Pix para pagamento"
                        className="w-44 h-44 object-contain"
                      />
                      {activeOrder.pixQrCode && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(activeOrder.pixQrCode || '');
                            setCopiedPix(true);
                            setTimeout(() => setCopiedPix(false), 2500);
                          }}
                          className="w-full py-2.5 px-4 rounded-lg bg-[#0B5EA8] text-white text-xs font-bold flex items-center justify-center gap-2"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedPix ? 'Código Pix Copiado!' : 'Copiar Código Pix'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {activeOrder.checkoutUrl && activeOrder.status === 'pendente' && (
                    <a
                      href={activeOrder.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-3 px-4 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black font-bold text-sm flex items-center justify-center gap-2"
                    >
                      <span>Abrir Página Segura de Pagamento</span>
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}

                  {activeOrder.receiptUrl && (
                    <a
                      href={activeOrder.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 px-4 rounded-lg bg-[#0B5EA8] text-white font-bold text-xs flex items-center justify-center gap-2"
                    >
                      <span>Ver Comprovante</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}

                  <div className="bg-[#000000] border border-[#1E232E] rounded-xl p-4 space-y-2">
                    <p className="text-xs font-bold text-[#B0B8C5]">Itens do Pedido</p>
                    {activeOrder.items.map((it, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs py-1 border-b border-[#1E232E] last:border-0"
                      >
                        <span className="text-slate-200">
                          {it.qty}x {it.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#F5B800]">
                          {formatBRL(it.total)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <a
                      href={`https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(
                        `Olá, Fase Certa! Acabei de gerar o pedido ${activeOrder.orderNumber} no valor de ${formatBRL(activeOrder.grossAmount)} pelo site.`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 px-4 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-black font-bold text-xs text-center"
                    >
                      Enviar Pedido no WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => setActiveOrder(null)}
                      className="py-2.5 px-4 rounded-lg bg-[#141821] text-white text-xs font-semibold"
                    >
                      Nova Compra
                    </button>
                  </div>
                </div>
              ) : cart.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <ShoppingBag className="w-10 h-10 text-[#0B5EA8] mx-auto" />
                  <p className="text-sm font-semibold text-white">Sua sacola está vazia</p>
                  <p className="text-xs text-[#B0B8C5] max-w-xs mx-auto">
                    Adicione lustres, perfis de LED, interruptores ou módulos do catálogo para pagar online.
                  </p>
                </div>
              ) : (
                <form id="store-checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-5">
                  <div className="space-y-2.5">
                    {cart.map((entry) => (
                      <div
                        key={entry.product.id}
                        className="bg-[#000000] border border-[#1E232E] rounded-xl p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-white truncate">
                            {entry.product.name}
                          </p>
                          <p className="font-mono tabular-nums text-xs text-[#F5B800] mt-0.5">
                            {formatBRL(entry.product.salePrice)} × {entry.qty} ={' '}
                            {formatBRL(entry.product.salePrice * entry.qty)}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateCartQty(entry.product.id, -1)}
                            aria-label="Diminuir quantidade"
                            className="p-1.5 rounded bg-[#141821] hover:bg-[#1E232E] text-white"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono tabular-nums text-xs w-6 text-center">
                            {entry.qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(entry.product.id, 1)}
                            aria-label="Aumentar quantidade"
                            className="p-1.5 rounded bg-[#141821] hover:bg-[#1E232E] text-white"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFromCart(entry.product.id)}
                            aria-label="Remover item"
                            className="p-1.5 rounded text-rose-400 hover:bg-rose-950/50 ml-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 pt-2 border-t border-[#1E232E]">
                    <p className="text-xs font-bold text-[#F5B800]">Seus Dados &amp; Entrega</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#B0B8C5] mb-1">
                          Nome Completo *
                        </label>
                        <input
                          type="text"
                          required
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Seu nome"
                          className="w-full px-3 py-2 rounded-lg bg-[#000000] border border-[#1E232E] text-xs text-white focus:outline-none focus:border-[#F5B800]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#B0B8C5] mb-1">
                          WhatsApp / Celular *
                        </label>
                        <input
                          type="tel"
                          required
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="(62) 99999-9999"
                          className="w-full px-3 py-2 rounded-lg bg-[#000000] border border-[#1E232E] text-xs text-white focus:outline-none focus:border-[#F5B800]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#B0B8C5] mb-1">
                          CPF ou CNPJ (opcional)
                        </label>
                        <input
                          type="text"
                          value={customerDocument}
                          onChange={(e) => setCustomerDocument(e.target.value)}
                          placeholder="Para nota fiscal"
                          className="w-full px-3 py-2 rounded-lg bg-[#000000] border border-[#1E232E] text-xs text-white focus:outline-none focus:border-[#F5B800]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#B0B8C5] mb-1">
                          Recebimento
                        </label>
                        <select
                          value={deliveryType}
                          onChange={(e) =>
                            setDeliveryType(e.target.value === 'entrega' ? 'entrega' : 'retirada')
                          }
                          className="w-full px-3 py-2 rounded-lg bg-[#000000] border border-[#1E232E] text-xs text-white focus:outline-none focus:border-[#F5B800]"
                        >
                          <option value="retirada">Retirar no Setor Garavelo B</option>
                          <option value="entrega">Entrega Goiânia / Região</option>
                        </select>
                      </div>
                    </div>

                    {deliveryType === 'entrega' && (
                      <div>
                        <label className="block text-[11px] text-[#B0B8C5] mb-1">
                          Endereço Completo para Entrega *
                        </label>
                        <input
                          type="text"
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="Rua, quadra, lote, setor e ponto de referência"
                          className="w-full px-3 py-2 rounded-lg bg-[#000000] border border-[#1E232E] text-xs text-white focus:outline-none focus:border-[#F5B800]"
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 pt-2 border-t border-[#1E232E]">
                    <p className="text-xs font-bold text-[#F5B800]">Forma de Pagamento Online</p>

                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutProvider('mercadopago');
                          setCheckoutMethod('pix');
                        }}
                        className={`p-3 rounded-lg border text-left flex items-center justify-between text-xs ${
                          checkoutProvider === 'mercadopago' && checkoutMethod === 'pix'
                            ? 'bg-[#0B5EA8]/20 border-[#F5B800] text-white'
                            : 'bg-[#000000] border-[#1E232E] text-[#B0B8C5]'
                        }`}
                      >
                        <span className="font-bold flex items-center gap-2">
                          <QrCode className="w-4 h-4 text-[#F5B800]" />
                          Pix Instantâneo (Mercado Pago)
                        </span>
                        <span className="text-[11px] text-emerald-400">Aprovação imediata</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutProvider('mercadopago');
                          setCheckoutMethod('checkout_web');
                        }}
                        className={`p-3 rounded-lg border text-left flex items-center justify-between text-xs ${
                          checkoutProvider === 'mercadopago' && checkoutMethod === 'checkout_web'
                            ? 'bg-[#0B5EA8]/20 border-[#F5B800] text-white'
                            : 'bg-[#000000] border-[#1E232E] text-[#B0B8C5]'
                        }`}
                      >
                        <span className="font-bold flex items-center gap-2">
                          <CreditCard className="w-4 h-4 text-[#1D7FD6]" />
                          Cartão de Crédito / Débito (Mercado Pago)
                        </span>
                        <span className="text-[11px] text-[#B0B8C5]">Checkout Seguro</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutProvider('infinitepay');
                          setCheckoutMethod('checkout_web');
                        }}
                        className={`p-3 rounded-lg border text-left flex items-center justify-between text-xs ${
                          checkoutProvider === 'infinitepay'
                            ? 'bg-[#0B5EA8]/20 border-[#F5B800] text-white'
                            : 'bg-[#000000] border-[#1E232E] text-[#B0B8C5]'
                        }`}
                      >
                        <span className="font-bold flex items-center gap-2">
                          <Zap className="w-4 h-4 text-[#F5B800]" />
                          InfinitePay (Pix ou Cartão até 12x)
                        </span>
                        <span className="text-[11px] text-[#B0B8C5]">Link Integrado</span>
                      </button>
                    </div>
                  </div>

                  {checkoutError && (
                    <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
                      {checkoutError}
                    </div>
                  )}
                </form>
              )}
            </div>

            {cart.length > 0 && !activeOrder && (
              <div className="px-6 py-4 border-t border-[#1E232E] bg-[#000000] space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#B0B8C5]">Total da Compra</span>
                  <span className="font-mono tabular-nums text-lg font-bold text-[#F5B800]">
                    {formatBRL(cartSubtotal)}
                  </span>
                </div>
                <button
                  type="submit"
                  form="store-checkout-form"
                  disabled={checkoutSubmitting}
                  className="w-full py-3 px-4 rounded-lg bg-[#F5B800] hover:bg-[#FFD000] text-black font-bold text-sm transition-colors disabled:opacity-60"
                >
                  {checkoutSubmitting ? 'Gerando Pagamento...' : 'Finalizar e Pagar Agora'}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
