# Fase 3 — Empréstimos: pedidos, entrega e prestações

## Âmbito
Pedido e aprovação (23/11/2026); entrega externa confirmada pelo Tesoureiro, cálculo dos juros, plano mensal de
prestações e depósito assistido pelo Tesoureiro (01/12/2026). O pagamento das prestações e as dívidas ficam para a
etapa seguinte da Fase 3. A aplicação regista operações feitas fora dela; não movimenta dinheiro.

## Regras (decisões da AGROEI de 23/11)
- O membro indica valor (MZN), prazo em meses, finalidade, garantia e anexa a declaração de dívida e compromisso assinada (sempre obrigatória).
- Aprovação igual à da suspensão, contando a direção ativa sem quem pede: 1 decide sozinho; 2 aprovam os dois; 3 ou mais bastam 3 aprovações que incluam Diretor, Tesoureiro e Secretário. Uma rejeição rejeita e o membro vê o motivo.
- Prazo de votação, garantia obrigatória ou opcional e juros (método e taxa): cada grupo define nas Definições (só o Diretor). O prazo é só um aviso.
- O pedido guarda os juros em vigor no momento do envio.
- Estados: Submetido → Em análise → Aprovado / Rejeitado; Cancelado pelo próprio antes da decisão; Aprovado → Desembolsado após a entrega.
- O Tesoureiro confirma a data da entrega e escolhe a primeira prestação; não anexa comprovativo da entrega. A data não pode ser futura e a primeira prestação deve ser posterior.
- Juros: percentagem fixa única sobre o capital; simples mensal sobre o capital; ou mensal sobre o saldo devedor. Capital e juros são divididos em prestações mensais, com o ajuste de centavos na última.
- O mutuário, Diretor e Tesoureiro veem a entrega e o plano. Secretário, outros membros, outros grupos e AGROEI não veem esses dados financeiros.
- Para quem não tem Android, o Tesoureiro escolhe um membro ativo ou perfil coletivo, indica valor, data, canal, referência e anexa comprovativo. O depósito fica pendente da validação normal; não credita saldo antes disso.

## Decisões da AGROEI de 02/12
- Membros pagam sempre 10% ao mês sobre o valor emprestado (ex.: 5.000 MT em 6 meses → 3.000 MT de juros). O método e a taxa das Definições ficam para empréstimos a não membros.
- Sem outro administrador para votar (ex.: o único administrador pede), qualquer outro membro ativo pode votar; basta 1 aprovação e uma rejeição rejeita.
- Para a etapa de pagamentos: ao vencer o prazo, a dívida renova automaticamente com 10% sobre o que falta; pagamentos parciais abatem primeiro os juros e depois o capital.

## Tabelas e segurança
- `loans`, `loan_votes`, `group_loan_settings`, `loan_disbursements` e `loan_installments` com RLS. Entrega e plano são visíveis apenas ao mutuário, Diretor e Tesoureiro; outros grupos e AGROEI não veem nada.
- Escrita só por funções seguras: `submit_loan_request`, `vote_loan`, `cancel_loan_request`, `set_group_loan_settings`, `disburse_loan` e `submit_member_deposit` (com registo na Atividade).
- Pedidos, votos, entregas e prestações não se apagam nem se alteram (triggers); documentos no bucket privado `comprovativos`. O membro beneficiário ou integrante do perfil coletivo pode abrir o comprovativo de um depósito assistido que lhe pertence.

## Ficheiros principais desta etapa
- `src/lib/loans.ts`, `src/lib/loan-queries.ts`, `src/components/app/LoanParts.tsx`, `src/components/app/LoanDeliveryParts.tsx`
- `src/components/app/TreasurerDepositDialog.tsx`, `src/lib/finance-queries.ts`, `src/routes/_authenticated/grupo/$groupId/depositos.tsx`, `atividade.tsx`
- `src/test/loans.test.ts`, `scripts/test-rls-fase3.ts`, migrations da entrega/prestações, depósito assistido e leitura do comprovativo.

## Testes
- `scripts/test-rls-fase3.ts`: 68/68; Fase 1: 91/91; Fase 2: 45/45. Cobre os três métodos de juros, arredondamentos, permissões, imutabilidade, depósito individual/coletivo assistido e comprovativo.
- Interface e regras: 53/53 em 5 ficheiros; `loans.test.ts`: 21 testes. Typecheck e build sem erros.
- Navegador: Tesoureiro confirmou entrega sem anexo; plano de 6 prestações visível ao Tesoureiro e ao membro; depósito assistido M-Pesa de 750 MT ficou pendente; zero erros de consola. Grupo, documentos e contas fictícias removidos no fim.

## Pendente para a AGROEI
- Empréstimos a não membros (padrinho) continuam por validar juridicamente.
- Multas, juros de mora e incumprimento (manual sec. 17).
- Distribuição dos juros entre membros (manual sec. 8.3).

## Pagamentos e dívida (03/12)
- O mutuário regista o pagamento como um depósito (valor, data, canal, referência, comprovativo); Tesoureiro ou Diretor aprova ou rejeita com motivo.
- Cada pagamento aprovado abate primeiro os juros e depois o capital. Depois da última prestação, a cada mês com capital por pagar, a dívida renova com 10% sobre o capital que falta.
- Primeiro pagamento aprovado → Em pagamento; dívida a zero → Liquidado. Atraso aparece como aviso de prazo terminado.
- Tabela `loan_payments` (RLS: mutuário, Diretor, Tesoureiro), funções `submit_loan_payment`, `review_loan_payment`, `loan_balance`; testes em `src/test/loan-payments.test.ts`.
