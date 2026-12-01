import { useState, type FormEvent } from "react";
import { addMonths, format } from "date-fns";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { LoanRow } from "@/lib/loan-queries";
import { buildInstallmentPlan, INTEREST_METHOD_LABEL, loanDeliveryProblem } from "@/lib/loans";
import { formatMZN } from "@/lib/finance";
import { errorMessage, formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const todayInput = () => format(new Date(), "yyyy-MM-dd");
const nextMonthInput = () => format(addMonths(new Date(), 1), "yyyy-MM-dd");

export function DisburseLoanDialog({ groupId, loan, onClose }: { groupId: string; loan: LoanRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [deliveryDate, setDeliveryDate] = useState(todayInput());
  const [firstDueDate, setFirstDueDate] = useState(nextMonthInput());
  const plan = buildInstallmentPlan({
    amount: loan.amount,
    termMonths: loan.term_months,
    method: loan.interest_method,
    rate: loan.interest_rate,
    firstDueDate,
  });

  const confirm = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("disburse_loan", {
        _loan_id: loan.id,
        _disbursement_date: deliveryDate,
        _first_installment_date: firstDueDate,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Entrega confirmada e plano de prestações criado.");
      qc.invalidateQueries({ queryKey: ["loans", groupId] });
      qc.invalidateQueries({ queryKey: ["audit", groupId] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const problem = loanDeliveryProblem(deliveryDate, firstDueDate, todayInput());
    if (problem) { toast.error(problem); return; }
    if (!plan.installments.length) { toast.error("Este pedido não tem juros definidos; não é possível criar o plano."); return; }
    confirm.mutate();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Confirmar entrega do empréstimo</DialogTitle>
          <DialogDescription>
            Confirme que {loan.borrower_name} recebeu {formatMZN(loan.amount)} fora da aplicação. Não é necessário comprovativo.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="delivery-date">Data da entrega *</Label>
              <Input id="delivery-date" type="date" max={todayInput()} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="first-due-date">Primeira prestação *</Label>
              <Input id="first-due-date" type="date" min={deliveryDate} value={firstDueDate} onChange={(e) => setFirstDueDate(e.target.value)} />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {loan.interest_method && loan.interest_rate !== null
              ? `${INTEREST_METHOD_LABEL[loan.interest_method]} · ${String(loan.interest_rate).replace(".", ",")}% · ${loan.term_months} prestações mensais`
              : "Este pedido antigo não tem método e taxa de juros guardados."}
          </p>
          {plan.installments.length ? (
            <Card className="grid grid-cols-3 gap-2 bg-muted/40 p-4 text-center">
              <div><p className="text-xs text-muted-foreground">Capital</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(loan.amount)}</p></div>
              <div><p className="text-xs text-muted-foreground">Juros totais</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(plan.interestTotal)}</p></div>
              <div><p className="text-xs text-muted-foreground">Total a pagar</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(plan.totalDue)}</p></div>
            </Card>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Voltar</Button>
            <Button type="submit" disabled={confirm.isPending || !plan.installments.length}>
              <CheckCircle2 /> {confirm.isPending ? "A confirmar…" : "Confirmar e criar plano"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LoanRepaymentPlan({ loan }: { loan: LoanRow }) {
  const d = loan.disbursement;
  if (!d) return null;
  return (
    <div className="mt-4 border-t pt-4">
      <div className="mb-3 flex items-center gap-2">
        <CalendarDays className="size-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Entrega e plano de prestações</h3>
      </div>
      <div className="mb-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
        <p>Entregue em <strong className="font-medium text-foreground">{formatDate(d.disbursement_date)}</strong><br />por {d.created_by_name ?? "Tesoureiro"}</p>
        <p>Juros: <strong className="font-medium tabular-nums text-foreground">{formatMZN(d.interest_total)}</strong><br />Total: <strong className="font-medium tabular-nums text-foreground">{formatMZN(d.total_due)}</strong></p>
        <p>Confirmado em {formatDateTime(d.created_at)}<br />O pagamento das prestações será registado na etapa seguinte.</p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[540px] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Prestação</th><th className="px-3 py-2">Vencimento</th>
              <th className="px-3 py-2 text-right">Capital</th><th className="px-3 py-2 text-right">Juros</th><th className="px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loan.installments.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 font-medium">{p.installment_number} / {loan.term_months}</td>
                <td className="px-3 py-2">{formatDate(p.due_date)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMZN(p.principal_amount)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMZN(p.interest_amount)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMZN(p.total_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
