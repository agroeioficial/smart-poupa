import type { Onboarding } from "./governance-queries";

export type OnboardingStep = "notificacoes" | "votos" | "termos" | "concluido";

/** Ordem obrigatória do primeiro acesso decidida pela AGROEI. */
export function onboardingStep(o: Pick<Onboarding, "notifications_answered_at" | "vote_cycle_ends_at" | "completed_at">, now = new Date()): OnboardingStep {
  if (o.completed_at) return "concluido";
  if (!o.notifications_answered_at) return "notificacoes";
  if (!o.vote_cycle_ends_at || new Date(o.vote_cycle_ends_at) <= now) return "votos";
  return "termos";
}

/** O fim guardado é exclusivo (00:00 do dia seguinte); a data mostrada é o último dia do ciclo. */
export function cycleEndLabelDate(exclusiveEnd: string): string {
  const d = new Date(exclusiveEnd);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function voteIsCurrent(exclusiveEnd: string | null, now = new Date()): boolean {
  return !!exclusiveEnd && new Date(exclusiveEnd) > now;
}

export const COLLECTIVE_STATUS_LABEL = {
  pendente_integrantes: "A aguardar todos os integrantes",
  pendente_direcao: "A aguardar a direção",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
} as const;

export function collectiveVoteStage(status: keyof typeof COLLECTIVE_STATUS_LABEL): "integrantes" | "direcao" | null {
  if (status === "pendente_integrantes") return "integrantes";
  if (status === "pendente_direcao") return "direcao";
  return null;
}
