import { describe, expect, it } from "vitest";
import { loanPaymentProblem, loanStatement } from "@/lib/loans";

// 5.000 MT, 6 meses a 10% → 3.000 MT de juros; última prestação a 2026-06-01.
const base = { amount: 5000, interestTotal: 3000, rate: 10, lastDueDate: "2026-06-01" };

describe("Pagamentos e dívida do empréstimo", () => {
  it("pagamento parcial abate primeiro os juros", () => {
    const s = loanStatement({ ...base, payments: [{ id: "a", amount: 3500, paymentDate: "2026-02-01" }], asOf: "2026-03-01" });
    expect(s.allocations[0]).toEqual({ id: "a", interest: 3000, principal: 500 });
    expect(s.interestDue).toBe(0);
    expect(s.principalDue).toBe(4500);
  });

  it("ao vencer o prazo renova com 10% sobre o capital que falta, mês a mês", () => {
    const pay = [{ id: "a", amount: 5000, paymentDate: "2026-05-01" }]; // juros 3000 + capital 2000 → faltam 3000
    expect(loanStatement({ ...base, payments: pay, asOf: "2026-06-30" }).totalDue).toBe(3000);
    const one = loanStatement({ ...base, payments: pay, asOf: "2026-07-01" });
    expect(one.renewals).toBe(1);
    expect(one.interestDue).toBe(300);
    expect(one.overdue).toBe(true);
    expect(loanStatement({ ...base, payments: pay, asOf: "2026-08-01" }).interestDue).toBe(600);
  });

  it("a renovação seguinte usa o capital que ficou depois de pagamentos parciais", () => {
    const s = loanStatement({
      ...base,
      payments: [{ id: "a", amount: 5000, paymentDate: "2026-05-01" }, { id: "b", amount: 1300, paymentDate: "2026-07-15" }],
      asOf: "2026-08-01",
    });
    expect(s.allocations[1]).toEqual({ id: "b", interest: 300, principal: 1000 });
    expect(s.interestDue).toBe(200); // 10% de 2000
    expect(s.principalDue).toBe(2000);
  });

  it("pago na totalidade não renova", () => {
    const s = loanStatement({ ...base, payments: [{ id: "a", amount: 8000, paymentDate: "2026-06-01" }], asOf: "2027-01-01" });
    expect(s.totalDue).toBe(0);
    expect(s.overdue).toBe(false);
  });

  it("não aceita pagar mais do que falta, descontando pendentes", () => {
    expect(loanPaymentProblem(2001, 3000, 1000)).not.toBeNull();
    expect(loanPaymentProblem(2000, 3000, 1000)).toBeNull();
  });
});
