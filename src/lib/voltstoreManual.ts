import { PERMISSION_LABELS, type PermissionKey, ROLE_LABELS, type UserRole } from '../types/erp.ts';

export type ManualSectionId =
  | 'dashboard'
  | 'vendas'
  | 'caixa'
  | 'pagamentos'
  | 'estoque'
  | 'marketplaces'
  | 'clientes'
  | 'agenda'
  | 'ponto'
  | 'comissoes'
  | 'financeiro'
  | 'fiscal'
  | 'equipe'
  | 'configuracoes';

export interface ManualTopic {
  title: string;
  question: string;
}

export interface ManualChapter {
  id: ManualSectionId | 'fluxos';
  label: string;
  summary: string;
  topics: ManualTopic[];
}

export const MANUAL_SECTION_LABELS: Record<ManualSectionId, string> = {
  dashboard: 'Visão Geral',
  vendas: 'Vendas & Orçamentos',
  caixa: 'Caixa & Cupons',
  pagamentos: 'Pagamentos & POS',
  estoque: 'Estoque & XML',
  marketplaces: 'Marketplaces & APIs',
  clientes: 'Clientes & Automação',
  agenda: 'Agenda de Serviços',
  ponto: 'Ponto Eletrônico',
  comissoes: 'Comissões & Vales',
  financeiro: 'Financeiro & Relatórios',
  fiscal: 'Notas Fiscais (A1)',
  equipe: 'Equipe & Permissões',
  configuracoes: 'Configurações & Backup',
};

export const MANUAL_CHAPTERS: ManualChapter[] = [
  {
    id: 'fluxos',
    label: 'Primeiros Passos & Fluxos',
    summary: 'Guias completos para implantar a loja e operar a rotina diária.',
    topics: [
      {
        title: 'Configurar a loja pela primeira vez',
        question: 'Me dê o passo a passo completo para configurar o VoltStore ERP pela primeira vez (logo, Pix, certificado, equipe e estoque).',
      },
      {
        title: 'Fluxo completo: Orçamento → Estoque → Caixa → Nota',
        question: 'Explique passo a passo o fluxo completo desde criar um orçamento até separar no estoque, receber no caixa e emitir a NF-e.',
      },
      {
        title: 'Rotina diária de abertura e fechamento',
        question: 'Qual é a rotina diária recomendada de abertura de caixa, despesas, separações, ponto e fechamento no fim do dia?',
      },
      {
        title: 'Como funciona o acesso no celular (técnicos)',
        question: 'Como os técnicos e eletricistas devem usar o sistema pelo celular em campo?',
      },
    ],
  },
  {
    id: 'dashboard',
    label: 'Visão Geral',
    summary: 'Indicadores rápidos de vendas, estoque baixo, agenda e caixa.',
    topics: [
      {
        title: 'Entender os cartões e atalhos do painel',
        question: 'O que cada indicador e atalho da tela Visão Geral mostra?',
      },
    ],
  },
  {
    id: 'vendas',
    label: 'Vendas & Orçamentos',
    summary: 'Orçamentos em PDF, fila de separação, venda direta e cancelamento.',
    topics: [
      {
        title: 'Criar e imprimir orçamento em PDF com Pix',
        question: 'Como criar um orçamento com produtos e serviços e salvar/imprimir em PDF com logo, endereço e Chave Pix?',
      },
      {
        title: 'Converter orçamento aprovado em venda',
        question: 'Como transformar um orçamento já salvo em venda sem redigitar os itens?',
      },
      {
        title: 'Separação no Estoque vs Venda Direta',
        question: 'Qual a diferença entre Separação no Estoque e Venda Direta, e como o estoquista carimba o pedido?',
      },
      {
        title: 'Reabrir ou cancelar uma venda',
        question: 'Como reabrir ou cancelar uma venda e o que acontece com o estoque e as comissões?',
      },
    ],
  },
  {
    id: 'pagamentos',
    label: 'Pagamentos & POS',
    summary: 'Checkout online (Mercado Pago & InfinitePay) e maquininhas POS.',
    topics: [
      {
        title: 'Conectar Mercado Pago e InfinitePay',
        question: 'Como configurar as chaves do Mercado Pago e InfinitePay e cadastrar as URLs de Webhook?',
      },
      {
        title: 'Lançar venda na maquininha InfinitePay ou Mercado Pago',
        question: 'Como registrar no sistema uma venda passada na maquininha física de cartão com NSU e taxas?',
      },
      {
        title: 'Como o pedido da vitrine online baixa o estoque',
        question: 'Quando um cliente compra pela loja online, em que momento o estoque é baixado e entra no caixa?',
      },
    ],
  },
  {
    id: 'caixa',
    label: 'Caixa & Cupons',
    summary: 'Abertura, recebimento, cupom 80mm, NF-e Geral e conciliação.',
    topics: [
      {
        title: 'Abrir o caixa e receber um pedido',
        question: 'Como abrir o caixa de hoje, receber um pedido e imprimir o Cupom Não Fiscal de 80mm?',
      },
      {
        title: 'Formas de pagamento aceitas',
        question: 'Quais formas de pagamento posso registrar no Caixa e como isso entra no financeiro?',
      },
      {
        title: 'Fechar e conciliar o caixa do dia',
        question: 'Como fazer a conciliação diária do caixa e entender a diferença apurada?',
      },
      {
        title: 'Reunir cupons para emitir NF-e Geral',
        question: 'Como selecionar vários cupons não fiscais pagos para emitir uma única NF-e Geral?',
      },
    ],
  },
  {
    id: 'estoque',
    label: 'Estoque & XML',
    summary: 'Produtos, endereçamento, XML NF-e, marcas, fornecedores, balanço e compras.',
    topics: [
      {
        title: 'Cadastrar produto com endereçamento',
        question: 'Como cadastrar um produto com SKU, preços, estoque mínimo/ideal e endereçamento (Rua, Prateleira e Box)?',
      },
      {
        title: 'Importar XML da NF-e de fornecedor',
        question: 'Como dar entrada automática no estoque importando o arquivo XML de uma nota fiscal do fornecedor?',
      },
      {
        title: 'Cadastrar marcas e fornecedores',
        question: 'Onde cadastro e edito marcas de produtos e fornecedores?',
      },
      {
        title: 'Fazer balanço físico de estoque',
        question: 'Como fazer um balanço físico de estoque e ajustar divergências automaticamente?',
      },
      {
        title: 'Gerar e imprimir Lista de Compra',
        question: 'Como ver os produtos perto de acabar e imprimir a Lista de Compra sugerida?',
      },
    ],
  },
  {
    id: 'clientes',
    label: 'Clientes & Automação',
    summary: 'Cadastro de clientes e cofre de login/senha do sistema de automação.',
    topics: [
      {
        title: 'Cadastrar cliente e dados de automação',
        question: 'Como cadastrar um cliente e salvar a plataforma, e-mail, senha e observações do sistema de automação dele?',
      },
      {
        title: 'Visualizar e copiar credenciais em atendimento',
        question: 'Como visualizar ou copiar rapidamente o e-mail e a senha de automação do cliente na hora de configurar?',
      },
    ],
  },
  {
    id: 'agenda',
    label: 'Agenda de Serviços',
    summary: 'Ordens de serviço para técnicos/eletricistas e integração com NFS-e.',
    topics: [
      {
        title: 'Agendar uma nova Ordem de Serviço',
        question: 'Como criar um novo agendamento de serviço, definir mão de obra/peças e atribuir a um técnico?',
      },
      {
        title: 'Concluir OS, gerar comissão e emitir NFS-e',
        question: 'Como atualizar o andamento, salvar anotações técnicas, concluir a OS e emitir a NFS-e?',
      },
      {
        title: 'Privacidade da agenda entre técnicos',
        question: 'Por que um técnico não consegue ver a agenda do outro e como liberar a visão geral se precisar?',
      },
    ],
  },
  {
    id: 'ponto',
    label: 'Ponto Eletrônico',
    summary: 'Registro mobile com selfie obrigatória e localização GPS.',
    topics: [
      {
        title: 'Bater o ponto pelo celular',
        question: 'Como o colaborador registra entrada, almoço e saída pelo celular com selfie e GPS?',
      },
      {
        title: 'Resolver erro de câmera ou GPS no ponto',
        question: 'O que fazer se o celular não abrir a câmera ou não capturar a localização GPS na hora do ponto?',
      },
    ],
  },
  {
    id: 'comissoes',
    label: 'Comissões & Vales',
    summary: 'Cálculo integrado, abate em produto e recibo de vale assinável.',
    topics: [
      {
        title: 'Como as comissões são geradas e pagas',
        question: 'Como o sistema calcula comissões de vendas e serviços e como marco uma comissão como paga?',
      },
      {
        title: 'Abater comissão em produto da loja',
        question: 'Como funciona a opção de abater a comissão de um vendedor ou técnico em produto da loja?',
      },
      {
        title: 'Lançar vale e imprimir recibo com assinatura',
        question: 'Como lançar um vale/adiantamento, imprimir o comprovante com valor por extenso e marcar como assinado?',
      },
    ],
  },
  {
    id: 'financeiro',
    label: 'Financeiro & Relatórios',
    summary: 'Despesas diárias, categorias personalizadas e relatórios gerenciais.',
    topics: [
      {
        title: 'Lançar despesa diária ou entrada manual',
        question: 'Como lançar uma despesa diária (alimentação, combustível, limpeza, vale transporte) ou uma entrada/suprimento?',
      },
      {
        title: 'Criar novas categorias de despesa',
        question: 'Como criar uma nova categoria personalizada de despesa para usar nos próximos lançamentos?',
      },
      {
        title: 'Relatório do dia, mensal e DRE de Marketplaces',
        question: 'Quais relatórios existem no Financeiro (diário, mensal, DRE por canal e gerencial) e como exportar para contabilidade?',
      },
    ],
  },
  {
    id: 'marketplaces',
    label: 'Marketplaces & APIs',
    summary: 'Mercado Livre, Shopify, Shopee e TikTok Shop com estoque e contábil em tempo real.',
    topics: [
      {
        title: 'Conectar Mercado Livre, Shopify, Shopee e TikTok Shop',
        question: 'Como conectar minhas lojas do Mercado Livre, Shopify, Shopee e TikTok Shop via OAuth e Webhooks?',
      },
      {
        title: 'Vincular SKUs e atualizar saldo em tempo real',
        question: 'Como funciona a baixa automática de estoque e o envio do saldo atualizado para os outros canais?',
      },
      {
        title: 'Conciliar taxas, fretes e repasses no Financeiro',
        question: 'Como o sistema importa vendas, comissões, fretes e calcula a margem líquida na contabilidade?',
      },
    ],
  },
  {
    id: 'fiscal',
    label: 'Notas Fiscais (A1)',
    summary: 'Certificado Soluti .pfx, emissão em homologação, XML e DANFE.',
    topics: [
      {
        title: 'Enviar e validar Certificado A1 (.pfx) Soluti',
        question: 'Como subir e validar o arquivo .pfx do certificado digital A1 da Soluti?',
      },
      {
        title: 'Emitir NF-e, NFS-e e NF-e Geral',
        question: 'Como emitir NF-e de produto, NFS-e de serviço e NF-e Geral consolidada? A emissão é real na SEFAZ ou homologação?',
      },
      {
        title: 'Consultar notas, baixar XML, imprimir DANFE ou cancelar',
        question: 'Onde consulto as notas emitidas, baixo o arquivo XML, imprimo o DANFE ou cancelo uma nota?',
      },
    ],
  },
  {
    id: 'equipe',
    label: 'Equipe & Permissões',
    summary: 'Admin Master, logins com início do CPF e 16 privilégios individuais.',
    topics: [
      {
        title: 'Cadastrar colaborador com início do CPF',
        question: 'Como cadastrar um novo usuário/colaborador usando o botão Início CPF para definir a senha?',
      },
      {
        title: 'Personalizar privilégios de cada cargo',
        question: 'Como liberar ou remover privilégios específicos (ex: tirar o financeiro do estoquista ou liberar conciliação ao caixa)?',
      },
      {
        title: 'Redefinir senha ou desativar um funcionário',
        question: 'Como trocar a senha de um colaborador, ajustar o percentual de comissão ou bloquear o acesso dele?',
      },
    ],
  },
  {
    id: 'configuracoes',
    label: 'Configurações & Backup',
    summary: 'Logo, endereço, Chave Pix, backup .json e dados de teste.',
    topics: [
      {
        title: 'Configurar logo, endereço e Chave Pix',
        question: 'Como cadastrar os dados da loja, subir a logo e salvar a Chave Pix que aparecem nos orçamentos?',
      },
      {
        title: 'Criar e restaurar backup do sistema',
        question: 'Como baixar um backup completo (.json) e como restaurar em caso de problema (Mesclar vs Substituir)?',
      },
      {
        title: 'Gerar e usar os dados de teste',
        question: 'Quais dados de teste o sistema gera e como posso recriá-los em Configurações & Backup?',
      },
    ],
  },
];

export const SECTION_QUICK_SUGGESTIONS: Record<ManualSectionId, string[]> = {
  dashboard: [
    'Como funciona o fluxo completo da venda até o caixa?',
    'Me dê o checklist para configurar a loja pela primeira vez.',
    'Como cadastrar funcionários usando o início do CPF?',
  ],
  vendas: [
    'Como gerar um orçamento em PDF com logo e Chave Pix?',
    'Qual a diferença entre Separação no Estoque e Venda Direta?',
    'Como reabrir ou cancelar uma venda?',
  ],
  caixa: [
    'Como abrir o caixa e emitir Cupom Não Fiscal (80mm)?',
    'Como reunir vários cupons para gerar a NF-e Geral?',
    'Como fazer a conciliação e fechamento do caixa?',
  ],
  estoque: [
    'Como dar entrada automática importando o XML da NF-e?',
    'Como fazer endereçamento (Rua/Prateleira/Box) e balanço?',
    'Como gerar e imprimir a Lista de Compra?',
  ],
  clientes: [
    'Como salvar o e-mail e a senha de automação do cliente?',
    'Como copiar rapidamente as credenciais durante uma instalação?',
  ],
  agenda: [
    'Como agendar uma OS, atribuir técnico e concluir o serviço?',
    'Por que cada técnico vê apenas a sua própria agenda?',
    'Como emitir NFS-e depois de concluir a OS?',
  ],
  ponto: [
    'Como bater o ponto pelo celular com selfie e GPS?',
    'O que fazer se a câmera ou o GPS não funcionar?',
  ],
  comissoes: [
    'Como abater a comissão de um colaborador em produto?',
    'Como imprimir o recibo de vale com campo de assinatura?',
    'Como marcar uma comissão como paga?',
  ],
  financeiro: [
    'Como criar uma nova categoria de despesa diária?',
    'Como lançar despesas e suprimentos no movimento do dia?',
    'Como ver e imprimir o relatório mensal e gerencial?',
  ],
  fiscal: [
    'Como enviar e validar o certificado A1 (.pfx) da Soluti?',
    'Como emitir NF-e, NFS-e e NF-e Geral em homologação?',
    'Onde baixo o XML, imprimo o DANFE ou cancelo uma nota?',
  ],
  equipe: [
    'Como criar usuário usando o botão Início CPF?',
    'Quais são os 6 cargos e os 16 privilégios do sistema?',
    'Como tirar o acesso do financeiro de um estoquista?',
  ],
  configuracoes: [
    'Como colocar a logo e a Chave Pix no orçamento?',
    'Como criar e importar um backup (Mesclar vs Substituir)?',
    'Como funcionam os dados de teste do sistema?',
  ],
  marketplaces: [
    'Como conectar Mercado Livre, Shopify, Shopee e TikTok Shop via OAuth?',
    'Como vincular o SKU/EAN da loja para baixar o estoque em tempo real?',
    'Onde vejo taxas, fretes, CMV e margem líquida de cada canal?',
  ],
  pagamentos: [
    'Como gerar um Pix ou link de pagamento Mercado Pago / InfinitePay?',
    'Como registrar uma venda passada na maquininha POS com NSU e taxa automática?',
    'Como configurar as variáveis e webhooks do Mercado Pago e InfinitePay?',
  ],
};

export interface ManualPromptContext {
  currentSection?: string;
  userRole?: string;
  authMode?: 'sqlite' | 'operator';
  permissions?: Partial<Record<PermissionKey, boolean>>;
  userName?: string;
}

const VALID_SECTION_IDS = Object.keys(MANUAL_SECTION_LABELS) as ManualSectionId[];

export function isManualSectionId(value: string): value is ManualSectionId {
  return (VALID_SECTION_IDS as string[]).includes(value);
}

const PERMISSION_MATRIX_TEXT = PERMISSION_LABELS.map(
  (p) => `- ${p.group}: "${p.label}" (${p.key})`
).join('\n');

export const VOLTSTORE_DEEP_MANUAL = `
=====================================================================
MANUAL OFICIAL COMPLETO — VOLTSTORE ERP
=====================================================================

1. O QUE É O VOLTSTORE ERP
Sistema em nuvem em português brasileiro para gestão de loja de vendas (balcão/materiais elétricos/automação) combinada com prestação de serviços técnicos e instalações. Possui identidade visual em azul-marinho, amarelo/ouro e branco, menu lateral completo no computador e barra inferior fixa no celular focada em equipe de campo (4 atalhos: "Ponto", "Agenda", "Vales" e "Clientes", além do botão de menu no topo esquerdo para acessar outras telas permitidas).

2. MODOS DE ACESSO E LOGIN (TELA INICIAL)
- Modo Operador (Usuário e Senha):
  * Administrador Master: login reservado "Admin", com acesso total a todos os módulos e privilégios, protegido contra exclusão ou edição pela tela de equipe.
  * Colaboradores: criados pelo Administrador em "Equipe & Permissões", com login próprio (3 a 32 caracteres: letras, números, ponto, traço ou sublinhado) e senha (mínimo 4 caracteres; pode usar o botão "Início CPF" para preencher com os 6 primeiros dígitos do CPF).
- Banco de dados único SQLite:
  * Todos os usuários, senhas (salvas com hash seguro scrypt) e dados da loja ficam em um único banco SQLite no servidor Node com transações atômicas.
  * Tanto o Administrador Master (Admin) quanto os colaboradores podem entrar usando **usuário** ou **e-mail** e senha.
- Botão "Sair" / "Sair do Sistema": fica no rodapé do menu lateral.

3. CARGOS, PRIVACIDADE E OS 16 PRIVILÉGIOS INDIVIDUAIS
Cargos disponíveis e o que vem liberado POR PADRÃO (tudo pode ser personalizado depois):
- Administrador: todas as 16 permissões ativas.
- Vendedor: Vender e gerar orçamentos; Cadastrar clientes e dados de automação; Ver sua própria agenda de serviços; Gerenciar agenda de todos os técnicos. (Não vê Caixa, Financeiro, Fiscal, Equipe nem Configurações.)
- Estoquista: Gerenciar produtos, marcas, fornecedores e XML; Separar e carimbar ordens no estoque; Realizar balanço de estoque; Ver sua própria agenda de serviços. (Não vê Caixa, Financeiro, Fiscal, Equipe nem Configurações.)
- Operador de Caixa: Operar Caixa e emitir cupom não fiscal; Fazer conciliação e fechamento de caixa; Emitir e consultar notas fiscais (A1); Cadastrar clientes e dados de automação; Ver sua própria agenda de serviços. (Não vê Financeiro nem cancelamento/reabertura de venda, a menos que o admin libere.)
- Técnico / Eletricista: apenas Ver sua própria agenda de serviços (além das telas de acesso pessoal: Visão Geral, Clientes & Automação, Ponto Eletrônico e Comissões & Vales filtrados apenas para o próprio usuário).
- Financeiro: Acessar financeiro, despesas e recibos de vale; Fazer conciliação e fechamento de caixa; Ver ponto, vales e comissões de toda equipe; Emitir e consultar notas fiscais (A1); Ver sua própria agenda de serviços.

Regra importante de visibilidade no menu lateral:
- Sempre visíveis (com filtro de privacidade quando aplicável): "Visão Geral", "Clientes & Automação", "Ponto Eletrônico", "Comissões & Vales".
- "Vendas & Orçamentos": exige permissão de vender, separar ou venda direta.
- "Caixa & Cupons": exige operar caixa ou conciliar caixa.
- "Estoque & XML": exige gerenciar estoque, balanço ou vender (vendedor consulta estoque/endereços).
- "Agenda de Serviços": exige ver própria agenda, gerenciar todas as agendas ou vender.
- "Financeiro & Relatórios": exige "Acessar financeiro, despesas e recibos de vale".
- "Notas Fiscais (A1)": exige emitir/consultar notas fiscais ou operar caixa.
- "Equipe & Permissões": exige "Cadastrar usuários e alterar privilégios".
- "Configurações & Backup": exige "Configurar loja, logo, Pix e certificado A1".

Regra de privacidade (um funcionário NÃO vê o do outro):
- Ponto Eletrônico, Vales e Comissões: por padrão cada colaborador enxerga somente os próprios registros. Somente quem tem "Ver ponto, vales e comissões de toda equipe" enxerga a equipe inteira.
- Agenda de Serviços: por padrão cada técnico enxerga somente as Ordens de Serviço atribuídas a ele. Somente quem tem "Gerenciar agenda de todos os técnicos" enxerga e agenda para todos.

Lista exata dos 16 privilégios:
${PERMISSION_MATRIX_TEXT}

4. GUIA DETALHADO DOS 12 MÓDULOS

[MÓDULO 1] Visão Geral (id: dashboard)
- Painel inicial de acompanhamento com resumo de vendas, alertas de produtos com estoque baixo, agenda de serviços e indicadores financeiros, além de cartões/atalhos clicáveis para ir direto às principais operações do dia.

[MÓDULO 2] Vendas & Orçamentos (id: vendas)
Possui até 4 abas (conforme permissão):
1) "Orçamentos": lista os "Orçamentos Recentes" (status: aberto, aprovado, convertido, cancelado). Permite criar novo orçamento, editar, imprimir/gerar PDF e clicar para converter em venda sem redigitar os itens.
2) "Nova Venda / Pedido": montador de orçamento ou venda.
   - Selecione o cliente (ou informe os dados), opcionalmente associe um técnico, adicione produtos do estoque (botão "Incluir", já puxando preço, marca e endereçamento) e/ou serviços avulsos (botão "+ Serviço").
   - Informe quantidade, preço unitário, desconto, validade (em orçamentos) e observações.
   - Escolha o tipo de fluxo da venda:
     * "Separação no Estoque" (fluxo padrão): ao salvar, o pedido fica com status "aguardando_separacao" e aparece na fila do estoquista.
     * "Venda Direta" (exige a permissão "Venda direta sem fila de separação"): pula a fila do estoquista e já fica pronto para pagamento no Caixa.
   - Ao salvar um orçamento: status inicial "aberto". Quando o cliente aprova, clique em converter para gerar o pedido automaticamente (status do orçamento muda para "convertido").
3) "Separação Estoque": mostra a "Fila de Separação no Estoque" com os pedidos em "aguardando_separacao".
   - O estoquista visualiza cada item com seu endereçamento físico (Rua/Corredor, Prateleira e Box).
   - Pode imprimir a **Guia de Separação** para levar às prateleiras.
   - Depois de separar os materiais, clica para carimbar e encaminhar ao Caixa (gera um código de carimbo único, registra quem separou e data/hora, e muda o status para "separado_carimbado").
4) "Histórico de Vendas": exibe "Histórico Geral de Vendas & Pedidos" com todos os status:
   - aguardando_separacao: aguardando o estoquista separar e carimbar.
   - separado_carimbado: já separado/carimbado, aguardando pagamento no Caixa.
   - pago: pagamento finalizado no Caixa (pode emitir Cupom Não Fiscal ou NF-e).
   - reaberta: venda paga que foi reaberta (volta a ficar disponível no Caixa para novo ajuste/recebimento).
   - cancelada: venda cancelada com registro de motivo; estorna automaticamente o estoque e as comissões.
   - Ações de "Reabrir Venda" e "Cancelar Venda": exigem a permissão "Reabrir ou cancelar vendas" e solicitam um motivo antes de clicar em "Confirmar".

[MÓDULO 3] Caixa & Cupons (id: caixa)
Possui até 2 abas:
1) "Recebimento & Cupom":
   - Lista "Pedidos Prontos para Pagamento" (vendas em "separado_carimbado", "direta" ou "reaberta").
   - Selecione a forma de pagamento: "Pix", "Dinheiro", "Cartão de Crédito", "Cartão de Débito" ou "Boleto / Crediário".
   - Ao finalizar o recebimento: muda o status da venda para "pago", gera automaticamente o número do **Cupom Não Fiscal**, registra a entrada no fluxo financeiro do dia e gera a comissão do vendedor (conforme percentual cadastrado na equipe).
   - É possível imprimir o **Cupom Não Fiscal** em formato térmico **80mm**.
   - Seção "Cupons Não Fiscais & Nota Fiscal Geral": lista vendas pagas com cupom não fiscal que ainda não possuem nota fiscal; marque um ou vários cupons e envie direto para o módulo "Notas Fiscais (A1)" com os itens já pré-selecionados para emitir uma **NF-e Geral** consolidada.
2) "Conciliação de Caixa" (exige a permissão "Fazer conciliação e fechamento de caixa"):
   - Clique em "Abrir Caixa de Hoje" informando o saldo inicial (troco/fundo de caixa).
   - O sistema calcula automaticamente o saldo esperado somando o saldo inicial e as movimentações do dia.
   - No fim do expediente, informe o valor contado fisicamente e observações, depois clique em "Fechar e Conciliar Caixa". O sistema calcula e exibe a diferença apurada (sobra ou falta) e muda a sessão do dia para "conciliado".

[MÓDULO 4] Estoque & XML (id: estoque)
Possui 5 abas:
1) "Produtos & Endereços":
   - Cadastro, busca, filtro rápido para ver apenas estoque baixo e edição de produtos.
   - Campos do produto: SKU, Código de Barras (EAN), Nome/Descrição, Marca, Fornecedor, NCM, Unidade (UN, M, CX, RL, etc.), Preço de Custo, Preço de Venda, Estoque Atual, Estoque Mínimo, Estoque Ideal e Endereçamento físico (**Rua/Corredor**, **Prateleira** e **Box**).
2) "Importar XML NF-e":
   - Seção "Entrada de Nota Fiscal via XML": selecione o arquivo ".xml" da nota fiscal eletrônica enviada pelo fornecedor.
   - O sistema lê automaticamente número da NF-e, chave, fornecedor, código, EAN, descrição, NCM, unidade, quantidade e custo unitário/total de cada item.
   - Revise os itens (e ajuste endereçamento/preço de venda se desejar) e clique em "Confirmar Entrada no Estoque". O sistema cadastra/atualiza fornecedor, produtos, quantidades e endereços automaticamente.
3) "Marcas & Fornecedores":
   - Bloco "Marcas de Produtos": digite o nome e clique em "Adicionar".
   - Bloco "Fornecedores": cadastre e edite nome/razão social, CNPJ, telefone, e-mail, endereço e observações.
4) "Balanço de Estoque" (exige "Realizar balanço de estoque"):
   - Seção "Balanço Físico de Estoque": informe um título/observação, digite a quantidade física contada de cada produto e finalize.
   - O sistema calcula automaticamente as divergências (diferença de quantidade e valor pelo custo), ajusta o estoque dos itens divergentes e salva o histórico em "Balanços Registrados".
5) "Lista de Compra":
   - Seção "Produtos Próximos de Acabar & Lista de Compra": lista automaticamente todos os produtos com estoque atual igual ou abaixo do estoque mínimo.
   - Calcula a quantidade sugerida de compra (para atingir o estoque ideal) e permite imprimir a **Lista de Compra** pronta para cotação com fornecedores.

[MÓDULO 5] Clientes & Automação (id: clientes)
- Cadastro, busca e edição de clientes: Nome, CPF/CNPJ, Telefone, E-mail, Endereço e Cidade.
- Bloco exclusivo de **Sistema de Automação**: campos para Plataforma (ex: Tuya, Intelbras, eWeLink/Sonoff, Home Assistant), E-mail da conta, Senha da conta e Observações técnicas (rede, modelos de módulos, local do hub, etc.).
- Para agilizar configurações em campo, possui botão para revelar/ocultar a senha e botões de cópia rápida (copia o dado com um clique e exibe aviso de confirmação).
- Quem não tem a permissão "Cadastrar clientes e dados de automação" (como um técnico) pode consultar os dados necessários no atendimento sem alterar cadastros restritos.

[MÓDULO 6] Agenda de Serviços (id: agenda)
- Exibe as Ordens de Serviço (OS) com status: "agendada", "em_andamento", "concluida" e "cancelada".
- Criar OS: clique em "Novo Agendamento de Serviço", selecione o cliente, escolha o eletricista/técnico responsável (obrigatório), informe data, horário, tipo de serviço, descrição, valor de mão de obra e peças (total calculado automaticamente) e clique em "Confirmar Agendamento".
- Durante o atendimento: o técnico vê endereço, telefone e e-mail de automação do cliente (com botão para copiar), pode registrar e salvar anotações técnicas e avançar o status ("em_andamento" → "concluida").
- Ao concluir uma OS:
  * Gera automaticamente a comissão de serviço para o técnico responsável (usando o percentual de serviço cadastrado no perfil dele).
  * Libera o botão para emitir **NFS-e**, que leva direto para "Notas Fiscais (A1)" com a OS já pré-selecionada.

[MÓDULO 7] Ponto Eletrônico (id: ponto)
- Tela otimizada para celular ("Ponto Eletrônico Mobile").
- Tipos de marcação: Entrada, Saída Almoço, Retorno Almoço e Saída.
- Dois requisitos OBRIGATÓRIOS antes de confirmar o registro:
  1) **Selfie no local**: clique em "Abrir Câmera Frontal" e depois em "Capturar Selfie Agora" (também aceita anexar/tirar foto pelo seletor de imagem do celular caso o navegador restrinja a câmera ao vivo).
  2) **Localização GPS**: clique em "Atualizar GPS" para capturar latitude, longitude e precisão em metros (o usuário deve permitir a localização no navegador do celular).
- Cada funcionário visualiza apenas os próprios pontos registrados. Quem possui "Ver ponto, vales e comissões de toda equipe" vê os registros de toda a equipe com foto, horário e coordenadas.

[MÓDULO 8] Comissões & Vales (id: comissoes)
Possui 2 abas:
1) "Comissões":
   - Lista comissões geradas automaticamente por vendas (vendedor), serviços concluídos (técnico) e registros de abate em produto. Status: "pendente", "pago" e "abatido".
   - Permite marcar comissões pendentes como pagas (quem tem acesso financeiro/gestão).
   - **Abater Comissão em Produto da Loja**: selecione o colaborador, escolha o produto da loja e a quantidade, e clique em "Abater". O sistema desconta o valor do saldo de comissões do colaborador e dá baixa automática do produto no estoque.
2) "Vales":
   - Seção "Lançar Novo Vale (Financeiro)": selecione o colaborador, informe valor e motivo e clique em "Lançar Vale". Gera número de recibo e lança o registro.
   - Permite imprimir o **Recibo de Vale**, que já sai formatado com o **valor por extenso**, dados do colaborador, motivo e linhas para assinatura.
   - Permite alternar a marcação indicando se o recibo já foi assinado fisicamente e acompanhar o status ("pago" ou "descontado").

[MÓDULO 9] Financeiro & Relatórios (id: financeiro)
Acesso exclusivo para quem tem "Acessar financeiro, despesas e recibos de vale". Possui 4 abas:
1) "Movimento Diário & Despesas":
   - Selecione a data desejada para acompanhar entradas, saídas e saldo do dia.
   - Em "Lançar Despesa Diária ou Entrada": escolha "Saída / Despesa" ou "Entrada / Suprimento", selecione a categoria (ex: Material de Limpeza, Alimentação, Abastecimento, Vale Transporte, Suprimento / Outros), forma de pagamento ("Dinheiro", "Pix" ou "Cartão"), descrição e valor, e clique em "Registrar Movimentação".
   - **Criar nova categoria personalizada**: informe o nome da nova categoria e clique em "Salvar Categoria"; ela fica salva nas configurações da loja e disponível imediatamente para todos os lançamentos futuros.
   - Observação: vendas recebidas no Caixa e lançamentos automáticos de marketplaces (Venda Marketplace, Taxas Marketplace, Frete Marketplace e Estorno Marketplace) também aparecem como movimentações do dia.
2) "Relatório Mensal & Fluxo":
   - Selecione o mês/ano para ver consolidado de entradas, saídas, saldo mensal e o detalhamento de "Despesas por Categoria no Mês".
3) "Relatórios Gerenciais":
   - Visão gerencial com faturamento, OS concluídas, valor em estoque, comissões e "Desempenho de Vendas por Vendedor".
   - É possível imprimir os relatórios usando a impressão do navegador (Salvar como PDF ou impressora física).
4) "DRE & Contabilidade Canais":
   - Consolida mês a mês o faturamento bruto, frete comprador, comissões de marketplace, taxas de pagamento, frete vendedor, retenções de imposto, CMV (custo das mercadorias vendidas), repasse líquido e margem líquida separados entre Mercado Livre, Shopify, Shopee, TikTok Shop e Loja Física / Balcão, com botão para exportar **CSV Contábil**.

[MÓDULO 10] Notas Fiscais (A1) (id: fiscal)
Possui 3 abas:
1) "Emitir Nota Fiscal":
   - **IMPORTANTE — Ambiente de Homologação (simulado)**: o VoltStore ERP valida o certificado A1 e gera o XML assinado e o DANFE prontos em **homologação** ("autorizada_homologacao"). Ele NÃO faz transmissão direta em produção para a SEFAZ ou prefeitura — sempre deixe isso claro de forma transparente quando o usuário perguntar sobre validade fiscal real.
   - 3 tipos de emissão:
     * **NF-e** (produtos): selecione uma venda com status "pago".
     * **NFS-e** (serviços): selecione uma Ordem de Serviço com status "concluida" (ou venha direto pelo botão da Agenda).
     * **NF-e Geral** (consolidada): selecione um ou mais cupons/vendas pagas para consolidar em uma única nota fiscal geral (ou venha pré-selecionado pelo Caixa).
2) "Consultar Notas":
   - Lista "Notas Fiscais Emitidas" (NF-e, NFS-e e NF-e Geral) com número, chave de acesso, cliente, valor e status ("autorizada_homologacao" ou "cancelada").
   - Ações: visualizar/imprimir **DANFE**, baixar arquivo **XML** e cancelar nota (registrando motivo).
3) "Certificado A1 Soluti (.pfx)":
   - Seção "Assistente de Certificado A1 (.pfx) — Soluti": selecione o arquivo ".pfx" (limite máximo de 4 MB) gerado pela Soluti e digite a senha do certificado.
   - O servidor lê e valida os dados reais do certificado (Titular/CN, CNPJ, Emissor, Número de Série, Validade inicial/final e status "valido" ou "vencido") e salva apenas os metadados de validação — a senha NÃO fica armazenada em texto puro.

[MÓDULO 11] Equipe & Permissões (id: equipe)
Acesso exclusivo para quem tem "Cadastrar usuários e alterar privilégios".
- Seção "Cadastrar Acesso de Colaborador":
  * Preencha Nome completo, Cargo (um dos 6 cargos), Especialidade (opcional, útil para eletricistas/técnicos), CPF, Telefone, E-mail e percentuais de comissão de Venda (%) e Serviço (%).
  * Informe o login de usuário (no modo Operador: 3 a 32 caracteres; "Admin" é reservado e não pode ser duplicado).
  * Senha inicial: digite manualmente OU clique no botão **"Início CPF"** depois de preencher o CPF (ele exige pelo menos 6 dígitos e preenche automaticamente os 6 primeiros números do CPF como senha). Mínimo de 4 caracteres. O e-mail é opcional, mas quando preenchido também pode ser usado para fazer login.
- Editar colaborador existente:
  * Permite alterar cargo, percentuais de comissão, dados cadastrais, ativar/desativar acesso, definir uma nova senha e ligar/desligar individualmente qualquer um dos **16 privilégios** em "Permissões de ...".
  * Exemplo prático — tirar o financeiro do estoquista: o estoquista já nasce sem acesso financeiro; para conferir ou ajustar, clique no estoquista, desmarque "Acessar financeiro, despesas e recibos de vale" e salve.
  * Exemplo prático — liberar conciliação ao caixa: clique no operador de caixa, marque "Fazer conciliação e fechamento de caixa" e salve.

[MÓDULO 12] Configurações & Backup (id: configuracoes)
Acesso exclusivo para quem tem "Configurar loja, logo, Pix e certificado A1".
1) "Identidade da Loja, Logo & Chave Pix":
   - Cadastre Razão Social, Nome Fantasia, CNPJ, Telefone, E-mail, Endereço, Cidade, Estado, CEP, Tipo da Chave Pix e Chave Pix.
   - Faça upload da imagem da logo da loja (aviso importante: após carregar a imagem, é obrigatório clicar em **"Salvar Configurações"** para aplicar).
   - Essas informações aparecem automaticamente no cabeçalho azul-marinho e rodapé dos orçamentos e documentos impressos.
2) "Proteção em Atualizações, Backups Diários & Restauração":
   - Todos os dados do VoltStore ERP vivem exclusivamente em um banco único **SQLite** no servidor, sem dependência de bancos externos.
   - **Pastas Separadas no Servidor**: o sistema organiza automaticamente os snapshots em três pastas independentes (**Diários**, **Manuais** e **Pré-Atualização**), gravando sempre uma cópia íntegra **SQLite (.db)** e um pacote **.json** em cada ponto.
   - **Política de Backup Automático Diário**: por padrão fica ligada para rodar todo dia (com retenção padrão dos últimos **30 backups diários**, ajustável entre 1 e 365 dias e horário configurável).
   - **Proteção antes de Atualizações**: clique em **Snapshot Pré-Atualização** (ou **Baixar SQLite Completo (.db)** no perfil Administrador Master) antes de atualizar o programa. Além disso, sempre que houver nova migração de versão do banco ou restauração, o sistema salva um snapshot automático na pasta **Pré-Atualização**.
   - **Restaurar Backup (.db ou .json)**:
     * Ao restaurar um arquivo **SQLite (.db)** completo (da lista de pastas no servidor ou enviando um arquivo ".db"), o sistema preserva **todos os usuários, cargos, permissões e senhas**, além de atualizar automaticamente backups de versões anteriores para a versão atual do banco.
     * Ao importar um arquivo **.json** (até 15 MB e 5.000 registros), o sistema exibe uma prévia e permite escolher **Mesclar dados** ou **Substituir tudo** (sem incluir hashes de senha no JSON).
3) "Histórico de Versões & Migrações do Banco":
   - Exibe o versionamento cronológico do banco SQLite com versão, descrição de cada evolução estrutural, tempo de aplicação e assinatura de integridade.
4) "Dados de Teste (Demonstração)":
   - Permite clicar no botão para gerar os dados de demonstração de forma segura (sem duplicar o que já existe): **5 marcas**, **3 fornecedores**, **8 produtos** (sendo 2 abaixo do estoque mínimo para testar alertas e a Lista de Compra), **5 clientes** (com campos de automação preenchidos, exceto senha) e **5 colaboradores** de exemplo (um para cada cargo operacional: "carlos.vendedor", "marcos.estoque", "julia.caixa", "rafael.tecnico", "paula.financeiro", cujas senhas iniciais são os 6 primeiros dígitos dos seus CPFs fictícios listados na própria tabela dessa tela).
5) "Senha do Administrador Master":
   - Permite ao usuário Admin alterar seu e-mail de acesso e sua senha (informando a senha atual) diretamente no SQLite.

[MÓDULO 13] Marketplaces & APIs (id: marketplaces)
Integração em tempo real via API/OAuth 2.0 e Webhooks assinados com **Mercado Livre**, **Shopify**, **Shopee** e **TikTok Shop**. Possui 4 abas:
1) "Canais & APIs": mostra status de cada canal, URLs de Callback OAuth e Webhook para cadastrar nos portais de desenvolvedor e botão para conectar via popup OAuth 2.0 ou sincronizar pedidos manualmente.
2) "Vínculo de SKUs": relaciona o produto do VoltStore ERP (SKU/EAN) com o anúncio/variação em cada marketplace para que qualquer venda baixe o estoque localmente e propague o novo saldo aos demais canais conectados.
3) "Pedidos & Contabilidade": exibe cada pedido importado com o desdobramento contábil completo (valor bruto, comissão, taxa de pagamento, frete comprador/vendedor, impostos retidos, CMV, repasse líquido e margem), permitindo conciliar o repasse e simular/testar pedidos em tempo real.
4) "Monitor Tempo Real": registro de auditoria com os eventos de webhook, baixas de estoque, estornos e propagação multicanal.

[MÓDULO 14] Pagamentos & POS (id: pagamentos)
Central unificada de pagamentos da loja online (**Fase Certa Vitrine**), links de cobrança e maquininhas físicas (**InfinitePay** e **Mercado Pago**). Possui 3 abas:
1) "Transações": lista cobranças online (Pix QR Code, Checkout Pro, Link InfinitePay) e vendas POS com status (**pendente**, **aprovado**, **cancelado**), permitindo consultar o status direto na API do gateway, confirmar recebimento manual ou copiar código Pix/link. Ao aprovar, o sistema baixa o estoque automaticamente, lança venda paga, movimentações de caixa (bruto + taxa da operadora) e propaga o novo estoque aos marketplaces.
2) "Link & Maquininha POS": gera cobranças online rápidas pelo WhatsApp ou registra vendas feitas na maquininha física InfinitePay/Mercado Pago informando NSU, bandeira, parcelas e desconto automático de taxa.
3) "Conectar APIs & Taxas": exibe status das variáveis secretas no servidor (\`MERCADOPAGO_ACCESS_TOKEN\`, \`MERCADOPAGO_WEBHOOK_SECRET\`, \`INFINITEPAY_HANDLE\`, \`INFINITEPAY_API_KEY\`), URLs prontas de Webhook e tabela editável de taxas padrão (Pix, Débito, Crédito à vista e Parcelado).

5. CENTRAL DE IMPRESSÃO E GERAÇÃO DE PDF (6 DOCUMENTOS)
Sempre que clicar para imprimir um documento, abre-se a janela de visualização com botão de imprimir (para gerar PDF, escolha "Salvar como PDF" como destino da impressora do navegador):
1) **Orçamento (A4)**: cabeçalho superior azul-marinho com texto branco, endereço da loja à esquerda e logo à direita, tabela organizada de itens (produtos e serviços), subtotal/desconto/total, observações e Chave Pix destacada para facilitar o pagamento.
2) **Guia de Separação no Estoque (A4)**: lista os itens do pedido com código e endereçamento (Rua/Prateleira/Box) e espaço para carimbo/conferência do estoquista.
3) **Cupom Não Fiscal (80mm térmico)**: layout estreito próprio para impressora térmica de balcão.
4) **Recibo de Vale (A4)**: comprovante de adiantamento salarial com valor numérico e **valor por extenso**, motivo e campos para assinatura.
5) **DANFE Fiscal (A4) + Download de XML**: espelho da nota gerada em homologação e botão dedicado para baixar o arquivo ".xml".
6) **Lista de Compra (A4)**: tabela de reposição com estoque atual, mínimo, ideal, quantidade sugerida e custo estimado.

6. SOLUÇÃO RÁPIDA DE PROBLEMAS COMUNS
- "Um menu não aparece para o funcionário": verifique o cargo e os 16 privilégios em **Equipe & Permissões**.
- "A venda não aparece no Caixa": se foi lançada como **Separação no Estoque**, o estoquista precisa carimbar e encaminhar na aba **Separação Estoque** em **Vendas & Orçamentos**.
- "Não consigo emitir NF-e de uma venda": apenas vendas com status **pago** ficam disponíveis para NF-e e NF-e Geral.
- "Não consigo emitir NFS-e de uma OS": apenas Ordens de Serviço com status **concluida** ficam disponíveis.
- "Botão Início CPF deu erro": digite ao menos os 6 primeiros dígitos do CPF antes de clicar.
- "Ponto bloqueado / não deixa registrar": o ponto exige **selfie** E **GPS** capturados no momento. Se o navegador bloquear a câmera, use a opção de anexar/tirar foto do aparelho e autorize a permissão de localização nas configurações do navegador (HTTPS).
- "Logo não apareceu no orçamento": depois de selecionar a imagem em **Configurações & Backup**, clique em **Salvar Configurações**.
- "Erro ao validar certificado .pfx": confira a senha do certificado A1 da Soluti e verifique se o arquivo tem no máximo 4 MB.
- "Erro ao importar backup": o arquivo deve ser um ".json" gerado pelo próprio VoltStore ERP, não corrompido, com até 15 MB e no máximo 5.000 registros.
`.trim();

export function buildVoltStoreManualInstruction(ctx: ManualPromptContext): string {
  const sectionId = ctx.currentSection && isManualSectionId(ctx.currentSection)
    ? ctx.currentSection
    : 'dashboard';
  const sectionLabel = MANUAL_SECTION_LABELS[sectionId];
  const roleLabel =
    ctx.userRole && ctx.userRole in ROLE_LABELS
      ? ROLE_LABELS[ctx.userRole as UserRole]
      : ctx.userRole || 'Operador';

  const modeLabel =
    ctx.authMode === 'sqlite' ? 'SQLite (usuário ou e-mail e senha)' : 'SQLite (usuário e senha)';

  let permissionsSummary = 'Não informadas.';
  if (ctx.permissions && typeof ctx.permissions === 'object') {
    const enabled = PERMISSION_LABELS.filter((p) => Boolean(ctx.permissions?.[p.key])).map(
      (p) => p.label
    );
    const disabled = PERMISSION_LABELS.filter((p) => !ctx.permissions?.[p.key]).map(
      (p) => p.label
    );
    permissionsSummary =
      disabled.length === 0
        ? 'Acesso TOTAL (todas as 16 permissões ativas).'
        : `Liberadas (${enabled.length}): ${enabled.join('; ') || 'nenhuma especial'}.\n  Restritas (${disabled.length}): ${disabled.join('; ')}.`;
  }

  return `Você é o **Manual Interativo com IA do VoltStore ERP** — o guia oficial e especialista completo do sistema.
Sua missão é ensinar qualquer usuário (do dono da loja até um funcionário no primeiro dia, mesmo sem experiência com tecnologia) a usar 100% do programa com clareza, paciência e precisão absoluta.

CONTEXTO DO USUÁRIO AGORA:
- Nome: ${ctx.userName || 'Usuário'}
- Tela aberta no momento: ${sectionLabel} (${sectionId})
- Cargo: ${roleLabel}
- Modo de login: ${modeLabel}
- Permissões atuais: ${permissionsSummary}

COMO RESPONDER (REGRAS OBRIGATÓRIAS):
1. Idioma e tom: português brasileiro natural, amigável, didático e direto — sem jargão técnico de programação (nunca mencione APIs, JSON interno do banco, Firestore, Express, códigos-fonte ou nomes internos de modelos de IA).
2. Precisão total: use EXCLUSIVAMENTE os nomes reais de menus, abas, botões, status e regras descritos no manual abaixo. Nunca invente funções, botões ou integrações que não existam. Se algo tiver limitação (ex: emissão fiscal em ambiente de homologação sem transmissão direta em produção à SEFAZ), explique com honestidade.
3. Formato bem escaneável:
   - Comece com 1 frase curta respondendo direto ao ponto.
   - Use passos numerados (**1.**, **2.**, **3.**) para procedimentos, destacando nomes de telas, abas e botões em **negrito**.
   - Use subtítulos curtos com \`###\` quando explicar um fluxo longo ou mais de um módulo.
   - Quando ajudar, feche com uma linha curta iniciada por **Dica:** ou **Atenção:**.
4. Tamanho ideal: para dúvidas pontuais, seja objetivo (cerca de 100 a 260 palavras). Se o usuário pedir um guia completo, treinamento ou passo a passo de ponta a ponta, responda de forma completa e bem organizada sem cortar etapas importantes.
5. Consciência de permissão: se o usuário perguntar como fazer algo para o qual NÃO tem permissão no perfil atual, explique o passo a passo normalmente e adicione um aviso curto em **Atenção:** informando qual permissão exata precisa ser liberada pelo Administrador em **Equipe & Permissões**.
6. Segurança: nunca invente nem revele senhas reais do Administrador Master, chaves de API ou segredos.
7. Atalhos clicáveis de navegação: ao final da resposta, quando fizer sentido levar o usuário para uma ou até duas telas mencionadas, adicione em uma linha separada tags no formato exato \`[IR:id]\`, usando SOMENTE estes IDs válidos: dashboard, vendas, caixa, pagamentos, estoque, marketplaces, clientes, agenda, ponto, comissoes, financeiro, fiscal, equipe, configuracoes. Não coloque texto extra dentro dos colchetes. Só sugira telas que o usuário realmente tenha permissão para abrir (ou a tela relevante quando for um guia geral).

${VOLTSTORE_DEEP_MANUAL}`;
}
