# Especificação de Segurança — VoltStore ERP (SQLite)

## 1. Invariantes de Dados e Armazenamento
1. **Isolamento de Banco e Backups**: O banco ativo (`voltstore.db`) permanece separado das subpastas de backup (`backups/daily/`, `backups/manual/`, `backups/pre-update/`), com permissão restrita (`0600`/`0700`) e verificação de confinamento de caminho.
2. **Consultas Parametrizadas e Sanitização**: Todas as leituras e gravações SQLite utilizam instruções preparadas (`?`) com lista explícita de coleções permitidas e bloqueio de chaves reservadas (`__proto__`, `constructor`, `prototype`, `passwordHash`, `password_hash`).
3. **Proteção de Credenciais**: Senhas de usuários são armazenadas apenas como hash criptográfico `scrypt` com sal individual; pacotes JSON de backup nunca incluem hashes de senha, e downloads/restaurações completas do arquivo `.db` exigem sessão do Administrador Master (`isMaster`).
4. **Atualizações e Migrações Seguras**: Antes de aplicar qualquer nova migração de versão ou restauração de backup, o servidor grava automaticamente um snapshot `.db` + `.json` em `backups/pre-update/`. Arquivos `.db` enviados para restauração passam por verificação de assinatura SQLite, `PRAGMA quick_check` e validação das tabelas essenciais antes da troca transacional.
5. **Autorização no Servidor (RBAC)**: Todas as rotas de escrita, backup, política diária e consulta de histórico validam token Bearer assinado em memória (HMAC) e permissões do perfil no SQLite.
