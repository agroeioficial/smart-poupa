# SMART POUPA — Roadmap

## Fase 1 — Fundação (concluída, a aguardar validação da AGROEI)
- [x] Base de dados multi-grupo com RLS (grupos, membros, papéis, dados privados, auditoria)
- [x] Testes de isolamento entre grupos e permissões
- [x] Proprietário AGROEI: agroeioficial@gmail.com
- [x] Autenticação (entrar, criar conta, recuperar palavra-passe)
- [x] Painel do utilizador, convites e área AGROEI
- [x] Área do grupo: início, membros, definições, atividade
- [x] Usar o ícone oficial SMART POUPA (logótipo, favicon e ícone da app instalada)
- [x] Testes de regras e verificação visual

## Fase 1 — Decisões da AGROEI (18/11)
- [x] Cadastro com todos os campos obrigatórios (base de dados)
- [x] Suspensão/exclusão com aprovação da direção (base de dados)
- [x] Histórico da direção visível a todos os membros (base de dados)
- [x] Tesoureiro vê dados sensíveis (só leitura)
- [x] Promoção a administrador por proposta com aprovação da direção (mesma regra)
- [x] Reativação com aprovação da direção
- [x] Páginas: cadastro obrigatório, pedidos e votos, separador Direção
- [x] Testes atualizados (72/72 na base de dados)

## Pedido de 20/11
- [x] Reaplicar correção da contagem de aprovações
- [x] AGROEI sem "Os meus grupos"; membro de um só grupo entra direto
- [x] Convite por email ao cadastrar; link aceita e pede só a palavra-passe; sem criar conta
- [ ] Envio real de emails: falta configurar o servidor de email (SMTP) e os endereços autorizados no Supabase (ação da AGROEI)

## Governança de membros (21/11)
- [x] Beneficiário confidencial por morte + histórico
- [x] Admissão com aprovação unânime (estado "A aguardar aprovação", ecrã de espera, aviso aos membros)
- [x] Perfis coletivos (uma cota) na lista de membros
- [x] Testes de segurança atualizados (91/91)

## Fase 2 — Depósitos e comprovativos (22/11)
- [x] Contas/carteiras do grupo (M-Pesa, e-Mola, mKesh, banco)
- [x] Submissão de depósito (individual ou perfil coletivo) com referência e comprovativo
- [x] Validação/rejeição por Tesoureiro ou Diretor; saldo só após aprovação
- [x] Estornos documentados; registos imutáveis e auditados
- [x] Testes de segurança (45/45 na base de dados; Fase 1 continua 91/91) e de interface
- [x] Decisões: sem prazo de validação; estorno por Tesoureiro ou Diretor

## Fase 3 — Empréstimos (23/11)
- [x] Pedido de empréstimo (valor, prazo, finalidade, garantia, declaração de dívida)
- [x] Votação da direção com a regra da suspensão; rejeição com motivo; cancelamento pelo membro
- [x] Regras por grupo: prazo de votação, garantia obrigatória, método e taxa de juros
- [x] Testes (44/44 na base de dados; Fase 1 91/91; Fase 2 45/45; interface 47/47) e verificação no navegador
- [x] Entrega externa confirmada pelo Tesoureiro, sem comprovativo, plano mensal de prestações e cálculo dos três métodos de juros (01/12)
- [x] Depósito registado pelo Tesoureiro em nome de membro sem Android ou perfil coletivo, com comprovativo e validação normal (01/12)
- [x] Testes desta etapa: Fase 3 68/68; Fase 1 91/91; Fase 2 45/45; interface 53/53; fluxos no navegador e limpeza dos dados fictícios
- [x] Decisões 02/12: membros a 10% ao mês sobre o valor emprestado; sem outro administrador, um membro ativo vota
- [x] Pagamentos das prestações como depósito (membro + comprovativo, Tesoureiro ou Diretor valida); juros primeiro; renovação mensal a 10% sobre o total restante, incluindo juros por pagar (confirmado 04/12)
- [ ] Multas, juros de mora e pagamento registado pelo Tesoureiro por membro sem Android: a pedido da AGROEI
- [ ] Empréstimos a não membros: aguarda validação jurídica da AGROEI

## Pendentes da Fase 1 (05/12)
- [x] Perfil coletivo: aprovação de todos os integrantes antes da aprovação final pela regra normal da direção; perfil só é criado depois das duas etapas
- [x] Primeiro acesso: preferência de notificações, dois votos por ciclo da poupança (1 de janeiro até à data final do grupo) e aceitação obrigatória dos termos antes de entrar/contar como membro
- [x] Aba "Termos do grupo": leitura por todos; revisões pela direção; concordância/discordância fundamentada sem bloquear acesso, feedback só para administradores e sugestões de regras
- [x] Testes reais: Fase 1 113/113; Fase 2 45/45; Fase 3 71/71; dados fictícios removidos. Teste visual no navegador não realizado por falta de créditos.
- [ ] Não fazer agora: SMTP, URL /convite, desativar cadastro público, texto-base dos termos/resumo das regras e avisos antigos de segurança

## Próximas fases (não iniciar sem pedido)
- Fase 4 — Administração · Fase 5 — SaaS AGROEI · Fase 6 — Exportação e PWA (ícones da app instalada já preparados)

## Correção da renovação (04/12)
- [x] Aplicar juros sobre toda a dívida restante (capital + juros), na base de dados e na aplicação; testar 1.100 → 1.210 e pagamentos parciais.
- [x] Validação: 33 testes locais, 72 testes na base de dados; leitura no navegador em computador e telemóvel; grupos fictícios removidos.
