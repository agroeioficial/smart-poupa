import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Check, Upload, Wallet, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { LoanRow } from "@/lib/loan-queries";
import { paymentAccountsQuery } from "@/lib/finance-queries";
import { CHANNEL_LABEL, RECEIPT_TYPES, formatMZN, parseAmount, receiptProblem, type PaymentChannel } from "@/lib/finance";
import { PAYABLE_LOAN_STATUSES, loanPaymentProblem, loanStatement } from "@/lib/loans";
import { errorMessage, formatDate } from "@/lib/format";
import { ReceiptButton } from "@/components/app/FinanceParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const CHANNELS = Object.keys(CHANNEL_LABEL) as PaymentChannel[];
const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type PaymentRow = {
  id: string; amount: number; payment_date: string; channel: PaymentChannel; transaction_ref: string;
  receipt_path: string; status: "pendente" | "aprovado" | "rejeitado"; rejection_reason: string | null; created_at: string;
};

const paymentsQuery = (groupId: string, loanId: string) => ({
  queryKey: ["loans", groupId, "payments", loanId],
  queryFn: async (): Promise<PaymentRow[]> => {
    const { data, error } = await supabase.from("loan_payments")
      .select("id, amount, payment_date, channel, transaction_ref, receipt_path, status, rejection_reason, created_at")
      .eq("loan_id", loanId).order("created_at");
    if (error) throw error;
    return (data ?? []).map((p) => ({ ...p, amount: Number(p.amount), status: p.status as PaymentRow["status"] }));
  },
});

const STATUS_LABEL = { pendente: "Pendente", aprovado: "Aprovado", rejeitado: "Rejeitado" } as const;

export function LoanPayments({ groupId, loan, isMine, canReview }: { groupId: string; loan: LoanRow; isMine: boolean; canReview: boolean }) {
  const qc = useQueryClient();
  const q = useQuery(paymentsQuery(groupId, loan.id));
  const [paying, setPaying] = useState(false);
  const [rejecting, setRejecting] = useState<PaymentRow | null>(null);
  const [reason, setReason] = useState("");
  const d = loan.disbursement;
  const lastDue = loan.installments.at(-1)?.due_date;

  const review = useMutation({
    mutationFn: async (v: { id: string; approve: boolean; reason?: string }) => {
      const { error } = await supabase.rpc("review_loan_payment", { _payment_id: v.id, _approve: v.approve, _reason: v.reason ?? "" });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast.success(v.approve ? "Pagamento aprovado." : "Pagamento rejeitado.");
      qc.invalidateQueries({ queryKey: ["loans", groupId] });
      qc.invalidateQueries({ queryKey: ["audit", groupId] });
      setRejecting(null); setReason("");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!d || !lastDue) return null;
  const payments = q.data ?? [];
  const approved = payments.filter((p) => p.status === "aprovado").map((p) => ({ id: p.id, amount: p.amount, paymentDate: p.payment_date }));
  const st = loanStatement({ amount: d.amount, interestTotal: d.interest_total, rate: loan.interest_rate ?? 10, lastDueDate: lastDue, payments: approved, asOf: todayInput() });
  const pending = payments.filter((p) => p.status === "pendente").reduce((s, p) => s + p.amount, 0);
  const alloc = new Map(st.allocations.map((a) => [a.id, a]));
  const canPay = isMine && PAYABLE_LOAN_STATUSES.includes(loan.status) && st.totalDue - pending > 0;

  return (
    <div className="mt-4 border-t pt-4">
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Wallet className="size-4 shrink-0 text-primary" />
          <h3 className="truncate text-sm font-semibold text-foreground">Pagamentos e dívida</h3>
        </div>
        {canPay ? <Button size="sm" onClick={() => setPaying(true)}>Registar pagamento</Button> : null}
      </div>
      {st.overdue ? (
        <p className="mb-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>Prazo terminado em {formatDate(lastDue)} com dívida por pagar. {st.renewals ? `Renovada ${st.renewals} ${st.renewals === 1 ? "vez" : "vezes"} com ${String(loan.interest_rate ?? 10).replace(".", ",")}% sobre toda a dívida restante, incluindo juros por pagar.` : `Renova a ${String(loan.interest_rate ?? 10).replace(".", ",")}% sobre toda a dívida restante, incluindo juros por pagar, a cada mês sem pagamento total.`}</span>
        </p>
      ) : null}
      <Card className="mb-3 grid grid-cols-3 gap-2 bg-muted/40 p-4 text-center">
        <div><p className="text-xs text-muted-foreground">Juros por pagar</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(st.interestDue)}</p></div>
        <div><p className="text-xs text-muted-foreground">Capital por pagar</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(st.principalDue)}</p></div>
        <div><p className="text-xs text-muted-foreground">Total em dívida</p><p className="mt-1 font-semibold tabular-nums">{formatMZN(st.totalDue)}</p></div>
      </Card>
      <p className="mb-3 text-xs text-muted-foreground">Cada pagamento aprovado abate primeiro os juros e depois o capital.{pending ? ` Pendente de validação: ${formatMZN(pending)}.` : ""}</p>
      {payments.length ? (
        <ul className="divide-y rounded-lg border">
          {payments.map((p) => {
            const a = alloc.get(p.id);
            return (
              <li key={p.id} className="grid gap-2 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <p className="font-medium tabular-nums">{formatMZN(p.amount)} · {formatDate(p.payment_date)} <Badge variant={p.status === "rejeitado" ? "destructive" : "secondary"} className="ml-1">{STATUS_LABEL[p.status]}</Badge></p>
                  <p className="text-xs text-muted-foreground">{CHANNEL_LABEL[p.channel]} · Ref. {p.transaction_ref}{a ? ` · Juros ${formatMZN(a.interest)} · Capital ${formatMZN(a.principal)}` : ""}</p>
                  {p.rejection_reason ? <p className="text-xs text-destructive">Motivo: {p.rejection_reason}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <ReceiptButton path={p.receipt_path} />
                  {canReview && p.status === "pendente" ? (
                    <>
                      <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ id: p.id, approve: true })}><Check /> Aprovar</Button>
                      <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => setRejecting(p)}><X /> Rejeitar</Button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Ainda não há pagamentos registados.</p>}

      {paying ? <PayDialog groupId={groupId} loan={loan} max={st.totalDue - pending} onClose={() => setPaying(false)} /> : null}
      <Dialog open={!!rejecting} onOpenChange={(o) => { if (!o) setRejecting(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rejeitar pagamento</DialogTitle><DialogDescription>O membro verá o motivo.</DialogDescription></DialogHeader>
          <Label htmlFor="lp-reason">Motivo *</Label>
          <Textarea id="lp-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>Voltar</Button>
            <Button variant="destructive" disabled={!reason.trim() || review.isPending} onClick={() => rejecting && review.mutate({ id: rejecting.id, approve: false, reason })}>Rejeitar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PayDialog({ groupId, loan, max, onClose }: { groupId: string; loan: LoanRow; max: number; onClose: () => void }) {
  const qc = useQueryClient();
  const accounts = useQuery(paymentAccountsQuery(groupId));
  const [channel, setChannel] = useState<PaymentChannel | "">("");
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const channelAccounts = (accounts.data ?? []).filter((a) => a.active && a.channel === channel);

  const submit = useMutation({
    mutationFn: async (v: { amount: number; date: string; ref: string; notes: string }) => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Sessão terminada. Entre novamente.");
      const ext = file!.type === "application/pdf" ? "pdf" : file!.type.split("/")[1] ?? "img";
      const path = `${groupId}/${u.user.id}/pagamentos-emprestimo/${crypto.randomUUID()}.${ext}`;
      const up = await supabase.storage.from("comprovativos").upload(path, file!, { contentType: file!.type, upsert: false });
      if (up.error) throw new Error(`O comprovativo não foi enviado: ${up.error.message}`);
      const { error } = await supabase.rpc("submit_loan_payment", {
        _loan_id: loan.id, _amount: v.amount, _payment_date: v.date, _channel: channel as PaymentChannel,
        _payment_account_id: (accountId || null) as string, _transaction_ref: v.ref, _receipt_path: path, _notes: v.notes,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Pagamento enviado. Fica pendente da validação do Tesoureiro ou Diretor.");
      qc.invalidateQueries({ queryKey: ["loans", groupId] });
      qc.invalidateQueries({ queryKey: ["audit", groupId] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = parseAmount(String(f.get("amount") ?? ""));
    const date = String(f.get("date") ?? "");
    const ref = String(f.get("ref") ?? "").trim();
    const problem = loanPaymentProblem(amount, max, 0);
    if (problem) { toast.error(problem); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayInput()) { toast.error("Indique uma data que não seja no futuro."); return; }
    if (!channel) { toast.error("Escolha o canal de pagamento."); return; }
    if (ref.length < 3 || ref.length > 80) { toast.error("Indique a referência / ID da transação (3 a 80 caracteres)."); return; }
    const rp = receiptProblem(file);
    if (rp) { toast.error(rp); return; }
    submit.mutate({ amount: amount!, date, ref, notes: String(f.get("notes") ?? "") });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Registar pagamento do empréstimo</DialogTitle>
          <DialogDescription>Pode pagar até {formatMZN(max)}. O pagamento abate primeiro os juros e só conta depois de validado.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="lp-amount">Valor (MT) *</Label><Input id="lp-amount" name="amount" inputMode="decimal" placeholder="0,00" /></div>
            <div className="space-y-1.5"><Label htmlFor="lp-date">Data do pagamento *</Label><Input id="lp-date" name="date" type="date" min={loan.disbursement?.disbursement_date} max={todayInput()} defaultValue={todayInput()} /></div>
          </div>
          <div className="space-y-1.5">
            <Label>Canal *</Label>
            <Select value={channel} onValueChange={(v) => { setChannel(v as PaymentChannel); setAccountId(""); }}>
              <SelectTrigger aria-label="Canal de pagamento"><SelectValue placeholder="Escolher" /></SelectTrigger>
              <SelectContent>{CHANNELS.map((c) => <SelectItem key={c} value={c}>{CHANNEL_LABEL[c]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {channelAccounts.length ? (
            <div className="space-y-1.5">
              <Label>Conta do grupo (opcional)</Label>
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger aria-label="Conta do grupo"><SelectValue placeholder="Sem conta associada" /></SelectTrigger>
                <SelectContent>{channelAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.institution ? `${a.institution} · ` : ""}{a.account_number}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-1.5"><Label htmlFor="lp-ref">Referência / ID da transação *</Label><Input id="lp-ref" name="ref" maxLength={80} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="lp-receipt">Comprovativo *</Label>
            <label htmlFor="lp-receipt" className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground hover:border-primary/50">
              <Upload className="size-4" /> {file ? file.name : "Escolher ficheiro (PDF ou imagem, até 5 MB)"}
            </label>
            <input id="lp-receipt" type="file" accept={RECEIPT_TYPES.join(",")} className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="space-y-1.5"><Label htmlFor="lp-notes">Notas (opcional)</Label><Textarea id="lp-notes" name="notes" rows={2} maxLength={500} /></div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={submit.isPending}>{submit.isPending ? "A enviar…" : "Enviar pagamento"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
