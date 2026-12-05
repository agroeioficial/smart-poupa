# SMART POUPA — Relatório da Fase 1 (Fundação)

Data: 18/11/2026 · Referência: Manual Mestre v1.0, secções 15 e 18.2

## Âmbito entregue
- Autenticação individual (entrar, criar conta, recuperar palavra-passe).
- Estrutura multi-grupo com `group_id` em todos os registos do grupo.
- Papéis: Proprietário AGROEI (plataforma); Diretor, Tesoureiro, Secretário e Membro (por grupo; uma pessoa pode acumular papéis num único registo).
- Estados de membro: Convidado → Ativo → Suspenso / Excluído (exclusão definitiva; nada é apagado).
- Cadastro, edição, pesquisa e listagem paginada de membros.
- Lista de membros visível aos membros apenas com nome, contacto e profissão, e só se o Diretor a ativar.
- Área AGROEI: criar grupos e atribuir o primeiro Diretor, sem acesso a membros ou dados pessoais.
- Histórico de atividade (só leitura) para o Diretor.
- Interface em português, responsiva, com o ícone oficial.

## Tabelas
| Tabela | Conteúdo |
| --- | --- |
| profiles | Nome e contacto da conta |
| platform_roles | Papel Proprietário AGROEI |
| platform_role_invites | Emails promovidos a AGROEI ao confirmar a conta (sem acesso pela aplicação) |
| groups | Nome, localidade, contactos oficiais, estado, opção "lista visível" |
| group_members | Nome, contacto, profissão, estado (dados partilháveis) |
| group_member_roles | Papéis por grupo |
| member_private_data | Email, documento, data de nascimento, morada (dados sensíveis) |
| audit_log | Quem fez o quê e quando |

## Regras de acesso (RLS)
- Leitura: cada pessoa só lê dados dos grupos onde está ativa (ou o nome do grupo que a convidou).
- Membros: o próprio registo; administradores veem todos do seu grupo; membros veem os ativos só com a lista ativada.
- Dados sensíveis: o próprio, Diretor e Secretário.
- Atividade: só o Diretor.
- AGROEI: lê grupos; não lê membros, dados sensíveis nem atividade.
- Escrita: nenhuma tabela aceita escrita direta; tudo passa por funções seguras que verificam o papel:
  `create_group` (AGROEI), `update_group_settings` (Diretor), `add_group_member` / `update_group_member` (Diretor, Secretário; papéis administrativos só pelo Diretor), `set_member_status` (Diretor; Secretário só para membros comuns; ninguém altera o próprio estado; mantém sempre um Diretor ativo), `set_member_roles` (Diretor), `accept_invitation` (o próprio).

## Testes executados
- `scripts/test-rls-fase1.ts` — 48/48 aprovados contra a base de dados real, com contas fictícias apagadas no fim. Inclui o critério da Fase 1: o Grupo B não vê nem altera nada do Grupo A, mesmo por chamadas diretas.
- `src/test/roles.test.ts` — 9 regras de permissões da interface.
- Teste no navegador: entrada, aceitar convite, cadastrar membro, definições, atividade, Área AGROEI (computador) e vista de membro (telemóvel).

## Decisões da AGROEI aplicadas (18–20/11/2026)
1. Dados sensíveis: Diretor, Secretário e Tesoureiro (o Tesoureiro só consulta).
2. Cadastro: nome, contacto, email, profissão, documento (tipo e número), data de nascimento e morada são obrigatórios.
3. Suspensão, exclusão, reativação e promoção a administrador: pedido de qualquer administrador com motivo; 1 administrador decide sozinho, 2 aprovam os dois, 3 ou mais aprovam o Diretor, o Tesoureiro e o Secretário; uma rejeição encerra o pedido.
4. Lista de membros começa desativada em cada grupo.
5. Histórico da direção visível a todos os membros do grupo (separador "Direção").
6. Ninguém cria conta: a direção cadastra e o convite segue por email; o link aceita o convite e pede só a palavra-passe.
7. A AGROEI não vê "Os meus grupos"; quem pertence a um só grupo entra direto nele.

## Pendente (ação da AGROEI no Supabase)
- Configurar um servidor de email próprio (SMTP) — o envio incluído no Supabase é muito limitado (poucos emails por hora).
- Autorizar os endereços da aplicação para convites (`/convite`) e desativar o registo público de contas.
- Substituição de administradores ausentes (secção 17) — regras de prazo ainda por definir.

## Pendentes concluídos em 05/12/2026
- Perfil coletivo por proposta: todos os integrantes aprovam primeiro; depois a direção decide pela regra normal. O perfil e a associação dos membros só existem no fim.
- Primeiro acesso: preferência de notificações, dois votos (empréstimo acima da poupança e empréstimos a não membros) e aceitação dos termos. Sem concluir, o novo membro fica pendente, sem dados do grupo e fora da contagem.
- Votos ligados ao ciclo da poupança: começa a 1 de janeiro e termina na data anual definida pelo Diretor; não podem mudar no mesmo ciclo. Ficam apenas registados para a Fase 4.
- Nova aba "Termos": versões, revisões pela direção, aviso interno, concordância ou discordância com motivo, decisão de manter/ajustar/retirar e sugestões de membros. Discordar não bloqueia o acesso; motivos são visíveis só à direção.
- Não foi escrito texto-base dos termos. A direção publica a versão inicial.

### Tabelas e acesso adicionados
- `member_onboarding`, `member_cycle_votes`: cada pessoa lê apenas os próprios registos.
- `group_terms_versions`: leitura pelos membros ativos do grupo.
- `group_terms_responses`: o próprio e a direção; feedback de discordância não é visível aos outros membros.
- `group_term_suggestions`: o autor e a direção.
- `collective_profile_requests`, `collective_profile_request_members`, `collective_profile_request_votes`: direção e integrantes propostos do próprio grupo.
- Nenhuma destas tabelas aceita escrita direta; RPCs seguras verificam membro, papel, grupo e auditoria.

### Verificação desta etapa
- Fase 1 contra a base real: 113/113; Fase 2: 45/45; Fase 3: 71/71. Grupos e contas fictícias removidos.
- Testes locais das regras de ordem do primeiro acesso, ciclo, perfil coletivo e navegação.
- O teste visual no navegador ficou por realizar por falta de créditos.
- Permanecem fora deste trabalho, por indicação da AGROEI: SMTP, URL `/convite`, desativação do cadastro público, texto-base dos termos e avisos antigos de segurança.
