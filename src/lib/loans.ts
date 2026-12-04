// Regras da Fase 3 (pedidos de empréstimo e votação da direção) para a interface.
// A base de dados aplica as mesmas regras (submit_loan_request, vote_loan, _loan_vote_state); manter em sincronia.
import { approvalProgress, isAdmin, type GroupRole } from "./roles";

export type LoanStatus =
  | "submetido"
  | "em_analise"
  | "aprovado"
  | "rejeitado"
  | "cancelado"
  | "desembolsado"
  | "em_pagamento"
  | "liquidado"
  | "em_incumprimento";

export const LOAN_STATUS_LABEL: Record<LoanStatus, string> = {
  submetido: "Submetido",
  em_analise: "Em análise",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
  cancelado: "Cancelado",
  desembolsado: "Desembolsado",
  em_pagamento: "Em pagamento",
  liquidado: "Liquidado",
  em_incumprimento: "Em incumprimento",
};

export type InterestMethod = "fixa_unica" | "simples_mensal" | "sobre_saldo";

export const INTEREST_METHOD_LABEL: Record<InterestMethod, string> = {
  fixa_unica: "Percentagem fixa única",
  simples_mensal: "Juro simples mensal",
  sobre_saldo: "Juro mensal sobre o que falta pagar",
};

export const INTEREST_METHOD_HINT: Record<InterestMethod, string> = {
  fixa_unica: "A taxa aplica-se uma vez sobre o valor emprestado.",
  simples_mensal: "A taxa aplica-se todos os meses sobre o valor inicial.",
  sobre_saldo: "A taxa aplica-se todos os meses sobre o capital ainda em dívida.",
};

/** Decisão da AGROEI (02/12/2026): empréstimos a membros têm sempre 10% ao mês sobre o valor emprestado. */
export const MEMBER_LOAN_INTEREST = { method: "simples_mensal" as InterestMethod, rate: 10 };
export const MEMBER_LOAN_INTEREST_TEXT = "10% ao mês sobre o valor emprestado";

export function isOpenLoan(status: LoanStatus) {
  return status === "submetido" || status === "em_analise";
}

/** Prazo do pedido em meses: inteiro de 1 a 120. */
export function parseTerm(input: string): number | null {
  const t = input.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 120 ? n : null;
}

/** Taxa de juros do grupo: 0 a 100 %, até 2 casas decimais (aceita vírgula). */
export function parseRate(input: string): number | null {
  const t = input.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : null;
}

export function loanRequestProblem(v: {
  amount: number | null;
  term: number | null;
  purpose: string;
  declaration: boolean;
  guaranteeRequired: boolean;
  guaranteeDescription: string;
  guaranteeFile: boolean;
}): string | null {
  if (v.amount === null) return "Indique um valor válido em MZN (até 2 casas decimais).";
  if (v.term === null) return "Indique o prazo em meses (de 1 a 120).";
  const p = v.purpose.trim().length;
  if (p < 5 || p > 1000) return "Descreva a finalidade (entre 5 e 1000 caracteres).";
  if (!v.declaration) return "Anexe a declaração de dívida e compromisso assinada.";
  if (v.guaranteeRequired && (!v.guaranteeDescription.trim() || !v.guaranteeFile))
    return "Este grupo exige garantia: descreva-a e anexe o documento ou fotografia.";
  return null;
}

/**
 * Votação do pedido (igual a _loan_vote_state na base de dados): a direção ativa conta-se sem o requerente,
 * com a mesma regra da suspensão — 1 → basta 1; 2 → os 2; 3 ou mais → 3 aprovações que cubram
 * Diretor, Tesoureiro e Secretário. Uma rejeição rejeita.
 * Sem outro administrador (ex.: o único administrador pede), qualquer outro membro ativo vota e basta 1 aprovação.
 */
export function loanApproval(opts: {
  board: { memberId: string; roles: GroupRole[] }[];
  borrowerMemberId: string;
  votes: { memberId: string; vote: "aprovado" | "rejeitado" }[];
}) {
  const eligible = opts.board.filter((b) => b.memberId !== opts.borrowerMemberId && isAdmin(b.roles));
  const rejected = opts.votes.some((v) => v.vote === "rejeitado");
  if (eligible.length === 0) {
    const have = opts.votes.filter((v) => v.vote === "aprovado" && v.memberId !== opts.borrowerMemberId).length;
    const state: "aprovado" | "rejeitado" | "pendente" = rejected ? "rejeitado" : have >= 1 ? "aprovado" : "pendente";
    return { state, need: 1, have: Math.min(have, 1), missingRoles: [] as GroupRole[], eligible, membersVote: true };
  }
  const progress = approvalProgress({
    eligible,
    approvals: opts.votes.filter((v) => v.vote === "aprovado").map((v) => v.memberId),
    rejected,
  });
  return { ...progress, eligible, membersVote: false };
}

/**
 * Só a direção vota (ou qualquer membro ativo quando não há outro administrador), nunca no próprio pedido,
 * uma só vez e enquanto o pedido está aberto.
 */
export function canVoteOnLoan(opts: {
  myRoles: GroupRole[];
  membersVote?: boolean;
  myMemberId: string | null;
  borrowerMemberId: string;
  status: LoanStatus;
  alreadyVoted: boolean;
}) {
  return (
    (isAdmin(opts.myRoles) || !!opts.membersVote) &&
    !!opts.myMemberId &&
    opts.myMemberId !== opts.borrowerMemberId &&
    isOpenLoan(opts.status) &&
    !opts.alreadyVoted
  );
}

/** Prazo de votação definido pelo grupo: só um aviso, o pedido continua aberto. */
export function voteDeadlinePassed(createdAt: string, deadlineDays: number | null, now = new Date()) {
  if (!deadlineDays) return false;
  return now.getTime() - new Date(createdAt).getTime() > deadlineDays * 86_400_000;
}

/** Os documentos do pedido só abrem para quem pediu, o Diretor e o Tesoureiro (o Secretário vota sem os ver). */
export function canOpenLoanDocuments(opts: { myRoles: GroupRole[]; isMine: boolean }) {
  return opts.isMine || opts.myRoles.includes("diretor") || opts.myRoles.includes("tesoureiro");
}

/** Só o Tesoureiro confirma uma entrega já aprovada; não há comprovativo de desembolso. */
export function canConfirmLoanDelivery(myRoles: GroupRole[], status: LoanStatus) {
  return myRoles.includes("tesoureiro") && status === "aprovado";
}

export type InstallmentPlanRow = {
  installmentNumber: number;
  dueDate: string;
  principal: number;
  interest: number;
  total: number;
};

export type InstallmentPlan = {
  installments: InstallmentPlanRow[];
  interestTotal: number;
  totalDue: number;
};

function monthAnniversary(isoDate: string, offset: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const target = month + offset;
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/**
 * Plano mensal em centavos, para coincidir com disburse_loan na base de dados.
 * Capital em parcelas iguais (a última recebe os arredondamentos). Na taxa fixa única e no
 * juro simples, o juro total também é dividido; no juro sobre saldo, calcula-se mês a mês.
 */
export function buildInstallmentPlan(opts: {
  amount: number;
  termMonths: number;
  method: InterestMethod | null;
  rate: number | null;
  firstDueDate: string;
}): InstallmentPlan {
  const { amount, termMonths, method, rate, firstDueDate } = opts;
  if (!method || rate === null || !Number.isInteger(termMonths) || termMonths < 1 || !firstDueDate) {
    return { installments: [], interestTotal: 0, totalDue: amount };
  }
  const amountCents = Math.round(amount * 100);
  const principalBase = Math.floor(amountCents / termMonths);
  const fixedInterest = method === "fixa_unica"
    ? Math.round((amountCents * rate) / 100)
    : method === "simples_mensal"
      ? Math.round((amountCents * rate * termMonths) / 100)
      : null;
  const interestBase = fixedInterest === null ? null : Math.floor(fixedInterest / termMonths);
  let opening = amountCents;
  let interestTotal = 0;
  const installments: InstallmentPlanRow[] = [];
  for (let i = 1; i <= termMonths; i++) {
    const principal = i < termMonths ? principalBase : amountCents - principalBase * (termMonths - 1);
    const interest = method === "sobre_saldo"
      ? Math.round((opening * rate) / 100)
      : i < termMonths
        ? interestBase!
        : fixedInterest! - interestBase! * (termMonths - 1);
    interestTotal += interest;
    installments.push({
      installmentNumber: i,
      dueDate: monthAnniversary(firstDueDate, i - 1),
      principal: principal / 100,
      interest: interest / 100,
      total: (principal + interest) / 100,
    });
    opening -= principal;
  }
  return { installments, interestTotal: interestTotal / 100, totalDue: (amountCents + interestTotal) / 100 };
}

export function loanDeliveryProblem(disbursementDate: string, firstDueDate: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(disbursementDate)) return "Indique a data da entrega.";
  if (disbursementDate > today) return "A data da entrega não pode ser no futuro.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate) || firstDueDate <= disbursementDate) {
    return "A primeira prestação deve vencer depois da data da entrega.";
  }
  return null;
}

export const PAYABLE_LOAN_STATUSES: LoanStatus[] = ["desembolsado", "em_pagamento", "em_incumprimento"];

export type LoanStatement = {
  principalDue: number;
  interestDue: number;
  totalDue: number;
  renewals: number;
  overdue: boolean;
  /** Repartição de cada pagamento aprovado, pela ordem em que foi aplicado. */
  allocations: { id: string; interest: number; principal: number }[];
};

/**
 * Dívida de um empréstimo entregue (igual a _loan_balance na base de dados).
 * Cada pagamento aprovado abate primeiro os juros e depois o capital. Depois da última prestação,
 * em cada aniversário mensal com dívida por pagar, a dívida renova com a taxa do empréstimo
 * sobre o total restante (capital + juros por pagar; 10% para membros).
 * Pagamentos no próprio dia contam antes da renovação.
 */
export function loanStatement(opts: {
  amount: number;
  interestTotal: number;
  rate: number;
  lastDueDate: string;
  payments: { id: string; amount: number; paymentDate: string }[];
  asOf: string;
}): LoanStatement {
  let p = Math.round(opts.amount * 100);
  let i = Math.round(opts.interestTotal * 100);
  let k = 0;
  const next = () => monthAnniversary(opts.lastDueDate, k + 1);
  const renew = (until: string, inclusive: boolean) => {
    while (p + i > 0 && (inclusive ? next() <= until : next() < until) && next() <= opts.asOf) {
      i += Math.round(((p + i) * opts.rate) / 100);
      k++;
    }
  };
  const allocations: LoanStatement["allocations"] = [];
  const sorted = opts.payments.filter((x) => x.paymentDate <= opts.asOf).sort((a, b) => a.paymentDate.localeCompare(b.paymentDate));
  for (const pay of sorted) {
    renew(pay.paymentDate, false);
    const cents = Math.round(pay.amount * 100);
    const toInterest = Math.min(cents, i);
    i -= toInterest;
    const toPrincipal = Math.min(p, cents - toInterest);
    p -= toPrincipal;
    allocations.push({ id: pay.id, interest: toInterest / 100, principal: toPrincipal / 100 });
  }
  renew(opts.asOf, true);
  return {
    principalDue: p / 100,
    interestDue: i / 100,
    totalDue: (p + i) / 100,
    renewals: k,
    overdue: p + i > 0 && opts.asOf > opts.lastDueDate,
    allocations,
  };
}

/** O valor a pagar não pode ultrapassar o que falta, descontando pagamentos ainda pendentes. */
export function loanPaymentProblem(amount: number | null, remaining: number, pending: number) {
  if (amount === null) return "Indique um valor válido em MZN (até 2 casas decimais).";
  if (Math.round(amount * 100) > Math.round((remaining - pending) * 100))
    return "O valor é superior ao que falta pagar (incluindo pagamentos pendentes).";
  return null;
}
