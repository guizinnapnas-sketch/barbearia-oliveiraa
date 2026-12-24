# Barbearia Oliveira — arquitetura

## Tecnologia
Node.js 22 (sem dependências externas), SQLite em disco, HTML/CSS/JavaScript.

| Arquivo | Função |
|---|---|
| server.js | API, autenticação (scrypt + sessões), permissões, agenda, upload |
| db.js | Tabelas, gatilhos contra horário duplicado, dados iniciais |
| public/ | Site, área do cliente e painel |
| test/ | Testes dos fluxos principais (`npm test`) |

## Banco de dados
users (perfil OWNER / MANAGER / CUSTOMER + permissões) → clients → appointments ← services, barbers (barber_services).
Agenda: business_hours, blocks. Dinheiro: payments, expenses. Conteúdo: media, reviews, notifications, settings.
Acesso: sessions, resets.

## Etapas
1. Banco e regras de agenda. 2. API e permissões. 3. Site, cliente e painel. 4. Testes. 5. Publicação (pendente).

## Publicar
- Variáveis: `SETUP_TOKEN` (código secreto, 12+ caracteres) e `DATA_DIR` (pasta em **disco persistente**, senão os dados se perdem).
- Comando: `npm start`. Use HTTPS. Uma única instância.
- Depois abra `/admin`, informe o código e crie a conta do proprietário.
- Faça cópia periódica da pasta `DATA_DIR` (backup).
