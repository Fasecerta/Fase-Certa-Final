import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { getApiAuthHeaders } from '../lib/erpDb';
import {
  MANUAL_CHAPTERS,
  MANUAL_SECTION_LABELS,
  ManualSectionId,
  SECTION_QUICK_SUGGESTIONS,
  isManualSectionId,
} from '../lib/voltstoreManual';
import { NavSection } from '../modules/DashboardView';
import { AuthMode, PermissionsMap, UserRole } from '../types/erp';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'model',
  text: 'Olá! Sou o **Manual Interativo do VoltStore ERP**. Conheço todas as telas, botões, fluxos e permissões do sistema.\n\nVocê pode digitar qualquer dúvida abaixo ou abrir a aba **Índice do Manual** para navegar por capítulo.',
};

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-bold text-navy-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <span
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-200/80 text-navy-900 font-semibold text-[11px]"
        >
          {token.slice(1, -1)}
        </span>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

function parseNavTargets(raw: string): { cleanText: string; targets: ManualSectionId[] } {
  const found: ManualSectionId[] = [];
  const cleanText = raw
    .replace(/\[IR:([a-z_]+)\]/gi, (_match, rawId: string) => {
      const normalized = rawId.toLowerCase();
      if (isManualSectionId(normalized) && !found.includes(normalized)) {
        found.push(normalized);
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleanText, targets: found };
}

function FormattedManualReply({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let key = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      const heading = trimmed.replace(/^#{2,3}\s+/, '').replace(/\*\*/g, '');
      blocks.push(
        <p
          key={key++}
          className="font-display font-bold text-navy-900 text-[12px] pt-2 first:pt-0 border-b border-slate-200 pb-1"
        >
          {heading}
        </p>
      );
      continue;
    }

    const numbered = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
    if (numbered) {
      blocks.push(
        <div key={key++} className="flex items-start gap-2">
          <span className="mt-0.5 w-5 h-5 rounded-full bg-navy-900 text-gold-300 text-[10px] font-bold flex items-center justify-center shrink-0">
            {numbered[1]}
          </span>
          <p className="flex-1 leading-relaxed text-slate-800">{renderInline(numbered[2])}</p>
        </div>
      );
      continue;
    }

    const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bullet) {
      blocks.push(
        <div key={key++} className="flex items-start gap-2 pl-1">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-gold-500 shrink-0" />
          <p className="flex-1 leading-relaxed text-slate-800">{renderInline(bullet[1])}</p>
        </div>
      );
      continue;
    }

    if (/^\*\*Dica:?\*\*/i.test(trimmed) || /^Dica:/i.test(trimmed)) {
      blocks.push(
        <div
          key={key++}
          className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-slate-800 leading-relaxed"
        >
          {renderInline(trimmed)}
        </div>
      );
      continue;
    }

    if (/^\*\*Atenção:?\*\*/i.test(trimmed) || /^Atenção:/i.test(trimmed)) {
      blocks.push(
        <div
          key={key++}
          className="px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-slate-800 leading-relaxed"
        >
          {renderInline(trimmed)}
        </div>
      );
      continue;
    }

    blocks.push(
      <p key={key++} className="leading-relaxed text-slate-800">
        {renderInline(trimmed)}
      </p>
    );
  }

  return <div className="space-y-2">{blocks}</div>;
}

export function AiSupportWidget({
  currentSection,
  userRole,
  authMode,
  permissions,
  visibleSections,
  onNavigate,
}: {
  currentSection: NavSection;
  userRole: UserRole;
  authMode: AuthMode;
  permissions: PermissionsMap;
  visibleSections: NavSection[];
  onNavigate: (section: NavSection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'indice'>('chat');
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [openChapters, setOpenChapters] = useState<Record<string, boolean>>({
    fluxos: true,
    [currentSection]: true,
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setOpenChapters((prev) => ({ ...prev, [currentSection]: true }));
  }, [currentSection]);

  useEffect(() => {
    if (open && activeTab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, open, activeTab]);

  useEffect(() => {
    if (open && activeTab === 'chat') {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open, activeTab]);

  const filteredChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return MANUAL_CHAPTERS;
    return MANUAL_CHAPTERS.map((ch) => {
      const chapterMatches =
        ch.label.toLowerCase().includes(q) || ch.summary.toLowerCase().includes(q);
      const matchingTopics = ch.topics.filter(
        (t) => t.title.toLowerCase().includes(q) || t.question.toLowerCase().includes(q)
      );
      if (chapterMatches) return ch;
      if (matchingTopics.length > 0) return { ...ch, topics: matchingTopics };
      return null;
    }).filter((c): c is NonNullable<typeof c> => c !== null);
  }, [searchQuery]);

  const sendQuestion = async (questionText: string, isRetry = false) => {
    const text = questionText.trim();
    if (!text || loading) return;

    setActiveTab('chat');
    setShowSuggestions(false);
    setErrorMsg('');
    setLastFailedQuestion('');

    const baseHistory = isRetry ? messages.slice(0, -1) : messages;
    if (!isRetry) {
      setMessages((prev) => [
        ...prev,
        {
          id: `u_${Date.now()}`,
          role: 'user',
          text,
        },
      ]);
      setInput('');
    }

    setLoading(true);

    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/support/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          message: text,
          history: baseHistory
            .filter((m) => m.id !== 'welcome')
            .slice(-16)
            .map((m) => ({ role: m.role, text: m.text })),
          currentSection,
          userRole,
          authMode,
          permissions,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!resp.ok || !json.reply) {
        setErrorMsg(json.error || 'Não foi possível obter resposta do manual de IA no momento.');
        setLastFailedQuestion(text);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: json.reply as string,
        },
      ]);
    } catch {
      setErrorMsg('Erro de conexão ao consultar o manual de IA.');
      setLastFailedQuestion(text);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleReset = () => {
    if (loading) return;
    setMessages([WELCOME_MESSAGE]);
    setErrorMsg('');
    setLastFailedQuestion('');
    setShowSuggestions(true);
    setActiveTab('chat');
  };

  const handleJumpToSection = (target: ManualSectionId) => {
    onNavigate(target);
    if (window.innerWidth < 1024) {
      setOpen(false);
    }
  };

  const currentSectionLabel = isManualSectionId(currentSection)
    ? MANUAL_SECTION_LABELS[currentSection]
    : 'Visão Geral';
  const suggestions = isManualSectionId(currentSection)
    ? SECTION_QUICK_SUGGESTIONS[currentSection]
    : SECTION_QUICK_SUGGESTIONS.dashboard;
  const hasConversation = messages.length > 1;

  return (
    <div className="no-print">
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-16 lg:bottom-6 right-4 lg:right-6 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-navy-900 hover:bg-navy-800 text-white border border-gold-400/50 shadow-lg text-xs font-bold transition-colors"
          aria-label="Abrir Manual Interativo com IA"
        >
          <BookOpen className="w-4 h-4 text-gold-400" />
          <span>Manual IA</span>
        </button>
      )}

      {open && (
        <div
          className={`fixed bottom-16 lg:bottom-6 right-3 lg:right-6 z-50 bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ${
            expanded
              ? 'w-[calc(100vw-1.5rem)] max-w-2xl h-[82vh]'
              : 'w-[calc(100vw-1.5rem)] max-w-md h-[76vh]'
          }`}
        >
          {/* Cabeçalho Azul Marinho */}
          <div className="bg-navy-900 text-white px-4 pt-3.5 pb-2.5 border-b border-navy-800 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-gold-400 text-navy-900 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display font-bold text-sm truncate">
                    Manual Interativo IA
                  </p>
                  <p className="text-[11px] text-gold-300 truncate">
                    Tela atual: {currentSectionLabel}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {hasConversation && (
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={loading}
                    title="Nova conversa"
                    aria-label="Iniciar nova conversa"
                    className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-navy-800 disabled:opacity-40"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  title={expanded ? 'Reduzir janela' : 'Ampliar leitura'}
                  aria-label={expanded ? 'Reduzir janela do manual' : 'Ampliar janela do manual'}
                  className="hidden sm:inline-flex p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-navy-800"
                >
                  {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Fechar manual"
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-navy-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Abas: Perguntar à IA / Índice do Manual */}
            <div className="grid grid-cols-2 gap-1.5 bg-navy-950/50 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                  activeTab === 'chat'
                    ? 'bg-gold-400 text-navy-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Perguntar à IA</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('indice')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                  activeTab === 'indice'
                    ? 'bg-gold-400 text-navy-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Índice do Manual</span>
              </button>
            </div>
          </div>

          {activeTab === 'indice' ? (
            <div className="flex-1 flex flex-col min-h-0 bg-slate-50">
              <div className="p-3 bg-white border-b border-slate-200 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar módulo, botão ou dúvida (ex: XML, Pix, vale)..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy-900/15 focus:border-navy-900"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {filteredChapters.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 text-center space-y-2">
                    <p className="text-xs text-slate-600">
                      Nenhum tópico exato encontrado para &ldquo;{searchQuery}&rdquo;.
                    </p>
                    <button
                      type="button"
                      onClick={() => void sendQuestion(searchQuery)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 text-white text-xs font-bold hover:bg-navy-800"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-gold-400" />
                      Perguntar direto à IA
                    </button>
                  </div>
                ) : (
                  filteredChapters.map((chapter) => {
                    const isSearching = searchQuery.trim().length > 0;
                    const isExpanded = isSearching || Boolean(openChapters[chapter.id]);
                    const isCurrent = chapter.id === currentSection;
                    const canOpenSection =
                      chapter.id !== 'fluxos' && visibleSections.includes(chapter.id);

                    return (
                      <div
                        key={chapter.id}
                        className={`rounded-xl border bg-white overflow-hidden ${
                          isCurrent ? 'border-gold-400' : 'border-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setOpenChapters((prev) => ({
                              ...prev,
                              [chapter.id]: !isExpanded,
                            }))
                          }
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-navy-900 truncate">
                              {chapter.label}
                              {isCurrent ? ' (você está aqui)' : ''}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{chapter.summary}</p>
                          </div>
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="px-3 pb-3 pt-1 border-t border-slate-100 space-y-1.5 bg-slate-50/60">
                            {chapter.topics.map((topic) => (
                              <button
                                key={topic.title}
                                type="button"
                                disabled={loading}
                                onClick={() => void sendQuestion(topic.question)}
                                className="w-full text-left px-2.5 py-2 rounded-lg bg-white border border-slate-200 hover:border-navy-900 hover:bg-amber-50/40 text-[11px] font-medium text-slate-800 flex items-center justify-between gap-2 transition-colors disabled:opacity-50"
                              >
                                <span>{topic.title}</span>
                                <ArrowRight className="w-3 h-3 text-navy-700 shrink-0" />
                              </button>
                            ))}
                            {canOpenSection && chapter.id !== 'fluxos' && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (chapter.id !== 'fluxos') {
                                    handleJumpToSection(chapter.id);
                                  }
                                }}
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-navy-900 hover:underline px-1 pt-0.5"
                              >
                                <span>Ir para {chapter.label}</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Atalhos Rápidos da Tela Atual */}
              {suggestions.length > 0 && (
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowSuggestions((prev) => !prev)}
                    className="w-full flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-600"
                  >
                    <span className="flex items-center gap-1">
                      <HelpCircle className="w-3 h-3 text-navy-700" />
                      Dúvidas rápidas sobre {currentSectionLabel}
                    </span>
                    {showSuggestions ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {showSuggestions && (
                    <div className="flex flex-wrap gap-1.5 mt-2 pb-0.5">
                      {suggestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={loading}
                          onClick={() => void sendQuestion(q)}
                          className="text-left text-[11px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-navy-900 text-navy-900 font-medium transition-colors disabled:opacity-50"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Histórico de Mensagens */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs bg-white min-h-0">
                {messages.map((m) => {
                  if (m.role === 'user') {
                    return (
                      <div key={m.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5 leading-relaxed whitespace-pre-wrap bg-navy-900 text-white font-medium">
                          {m.text}
                        </div>
                      </div>
                    );
                  }

                  const { cleanText, targets } = parseNavTargets(m.text);
                  const allowedTargets = targets.filter(
                    (t) => visibleSections.includes(t) && t !== currentSection
                  );

                  return (
                    <div key={m.id} className="flex justify-start">
                      <div className="max-w-[92%] rounded-2xl rounded-bl-sm px-3.5 py-3 bg-slate-50 border border-slate-200 space-y-2.5">
                        <FormattedManualReply text={cleanText} />
                        {allowedTargets.length > 0 && (
                          <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-1.5">
                            {allowedTargets.map((target) => (
                              <button
                                key={target}
                                type="button"
                                onClick={() => handleJumpToSection(target)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 text-[11px] font-bold transition-colors"
                              >
                                <span>Abrir {MANUAL_SECTION_LABELS[target]}</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {loading && (
                  <div className="flex justify-start">
                    <div className="bg-slate-50 border border-slate-200 text-slate-600 rounded-2xl rounded-bl-sm px-3.5 py-2.5 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-gold-400 animate-pulse" />
                      <span>Consultando o manual do VoltStore ERP...</span>
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 space-y-2">
                    <p>{errorMsg}</p>
                    {lastFailedQuestion && (
                      <button
                        type="button"
                        onClick={() => void sendQuestion(lastFailedQuestion, true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Tentar novamente
                      </button>
                    )}
                  </div>
                )}
                <div ref={endRef} />
              </div>

              {/* Campo de Envio */}
              <form
                onSubmit={handleSubmit}
                className="p-3 border-t border-slate-200 bg-slate-50 flex items-center gap-2 shrink-0"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Pergunte como fazer qualquer coisa no sistema..."
                  disabled={loading}
                  className="flex-1 px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-navy-900/20 focus:border-navy-900"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  className="p-2.5 rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 disabled:opacity-50 transition-colors shrink-0"
                  aria-label="Enviar dúvida"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  );
}
