import type { Membership } from "./queries";

/** Grupos que contam para o menu "Os meus grupos": ativos ou com convite por aceitar. */
export function relevantGroups(memberships: Membership[]) {
  return memberships.filter((m) => m.group && (m.status === "ativo" || m.status === "convidado" || m.status === "pendente_aprovacao"));
}

/** Um único grupo ativo abre direto; um pendente abre o primeiro acesso ou o ecrã de espera. */
export function singleGroupId(memberships: Membership[]): string | null {
  const relevant = relevantGroups(memberships);
  return relevant.length === 1 && ["ativo", "pendente_aprovacao"].includes(relevant[0]!.status) ? relevant[0]!.group_id : null;
}

/** O menu "Os meus grupos" só aparece a quem pertence a mais de um grupo (nunca à AGROEI). */
export function showMyGroups(memberships: Membership[], isOwner: boolean) {
  return !isOwner && relevantGroups(memberships).length > 1;
}
