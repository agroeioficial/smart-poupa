import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Upload, UserRoundPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { depositTargetsQuery, paymentAccountsQuery } from "@/lib/finance-queries";
import { collectiveProfilesQuery } from "@/lib/queries";
import { CHANNEL_LABEL, RECEIPT_TYPES, parseAmount, receiptProblem, type PaymentChannel } from "@/lib/finance";
import { errorMessage } from "@/lib/format";
import { Button } from "@/components/ui/button";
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

export function TreasurerDepositDialog({ groupId, userId, onClose }: { groupId: string; userId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const members = useQuery(depositTargetsQuery(groupId));
  const profiles = useQuery(collectiveProfilesQuery(groupId));
  const accounts = useQuery(paymentAccountsQuery(groupId));
  const [target, setTarget] = useState("");
  const [channel, setChannel] = useState<PaymentChannel | "">("");
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const channelAccounts = (accounts.data ?? []).filter((a) => a.active && a.channel === channel);

  const submit = useMutation({
    mutationFn: async (v: { amount: number; date: string; ref: string; notes: string }) => {
      const ext = file!.type === "application/pdf" ? "pdf" : file!.type.split("/")[1] ?? "img";
      const path = `${groupId}/${userId}/depositos-assistidos/${crypto.randomUUID()}.${ext}`;
      const up = await supabase.storage.from("comprovativos").upload(path, file!, { contentType: file!.type, upsert: false });
      if (up.error) throw new Error(`O comprovativo não foi enviado: ${up.error.message}`);
      const [kind, id] = target.split(":");
      const { error } = await supabase.rpc("submit_member_deposit", {
        _group_id: groupId,
        _member_id: (kind === "member" ? id : null) as string,
        _collective_profile_id: (kind === "profile" ? id : null) as string,
        _amount: v.amount,
        _deposit_date: v.date,
        _channel: channel as PaymentChannel,
        _payment_account_id: (accountId || null) as string,
        _transaction_ref: v.ref,
        _receipt_path: path,
        _notes: v.notes,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Depósito registado. Fica pendente da validação normal.");
      for (const key of ["deposits", "my-savings", "group-savings", "audit"]) qc.invalidateQueries({ queryKey: [key, groupId] });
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
    if (!target.includes(":")) { toast.error("Escolha o membro ou perfil coletivo."); return; }
    if (amount === null) { toast.error("Indique um valor válido em MZN (até 2 casas decimais)."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayInput()) { toast.error("Indique uma data de depósito que não seja no futuro."); return; }
    if (!channel) { toast.error("Escolha o canal de pagamento."); return; }
    if (ref.length < 3 || ref.length > 80) { toast.error("Indique a referência / ID da transação (3 a 80 caracteres)."); return; }
    const problem = receiptProblem(file);
    if (problem) { toast.error(problem); return; }
    submit.mutate({ amount, date, ref, notes: String(f.get("notes") ?? "") });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Registar depósito por um membro</DialogTitle>
          <DialogDescription>Para membros sem Android. Escolha o destino e anexe o comprovativo; o depósito ainda precisa de validação.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3" noValidate>
          <div className="space-y-1.5">
            <Label>Membro ou perfil coletivo *</Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger aria-label="Membro ou perfil coletivo"><SelectValue placeholder="Escolher destino" /></SelectTrigger>
              <SelectContent>
                {(members.data ?? []).map((m) => <SelectItem key={m.id} value={`member:${m.id}`}>{m.full_name}</SelectItem>)}
                {(profiles.data ?? []).map((p) => <SelectItem key={p.id} value={`profile:${p.id}`}>{p.name} · perfil coletivo</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="td-amount">Valor (MT) *</Label><Input id="td-amount" name="amount" inputMode="decimal" placeholder="0,00" /></div>
            <div className="space-y-1.5"><Label htmlFor="td-date">Data do depósito *</Label><Input id="td-date" name="date" type="date" max={todayInput()} defaultValue={todayInput()} /></div>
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
          <div className="space-y-1.5"><Label htmlFor="td-ref">Referência / ID da transação *</Label><Input id="td-ref" name="ref" maxLength={80} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="td-receipt">Comprovativo *</Label>
            <label htmlFor="td-receipt" className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground hover:border-primary/50">
              <Upload className="size-4" /> {file ? file.name : "Escolher ficheiro (PDF ou imagem, até 5 MB)"}
            </label>
            <input id="td-receipt" type="file" accept={RECEIPT_TYPES.join(",")} className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="space-y-1.5"><Label htmlFor="td-notes">Notas (opcional)</Label><Textarea id="td-notes" name="notes" rows={2} maxLength={500} /></div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={submit.isPending}><UserRoundPlus /> {submit.isPending ? "A registar…" : "Registar depósito"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
