import { describe, expect, it } from "vitest";
import { collectiveVoteStage, cycleEndLabelDate, onboardingStep, voteIsCurrent } from "@/lib/governance";

describe("Primeiro acesso", () => {
  const base = { notifications_answered_at: null, vote_cycle_ends_at: null, completed_at: null };
  it("notificações são o primeiro passo obrigatório", () => {
    expect(onboardingStep(base)).toBe("notificacoes");
  });
  it("os dois votos vêm depois das notificações e antes dos termos", () => {
    expect(onboardingStep({ ...base, notifications_answered_at: "2026-03-01" })).toBe("votos");
    expect(onboardingStep({ ...base, notifications_answered_at: "2026-03-01", vote_cycle_ends_at: "2027-01-01" }, new Date("2026-03-01"))).toBe("termos");
  });
  it("sem aceitar os termos o acesso não fica concluído", () => {
    expect(onboardingStep({ notifications_answered_at: "2026-03-01", vote_cycle_ends_at: "2027-01-01", completed_at: null }, new Date("2026-03-01"))).toBe("termos");
  });
});

describe("Ciclo da poupança", () => {
  it("quem vota em março termina no fim do ciclo do grupo, não um ano depois", () => {
    expect(voteIsCurrent("2027-01-01T00:00:00Z", new Date("2026-03-15T12:00:00Z"))).toBe(true);
    expect(cycleEndLabelDate("2027-01-01T00:00:00Z")).toBe("2026-12-31");
  });
  it("o voto deixa de ser atual depois do fim do ciclo", () => {
    expect(voteIsCurrent("2027-01-01T00:00:00Z", new Date("2027-01-01T00:00:00Z"))).toBe(false);
  });
});

describe("Perfil coletivo", () => {
  it("todos os integrantes decidem antes da direção", () => {
    expect(collectiveVoteStage("pendente_integrantes")).toBe("integrantes");
    expect(collectiveVoteStage("pendente_direcao")).toBe("direcao");
  });
  it("perfil decidido não aceita mais votos", () => {
    expect(collectiveVoteStage("aprovado")).toBeNull();
    expect(collectiveVoteStage("rejeitado")).toBeNull();
  });
});
