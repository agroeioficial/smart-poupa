import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, FileCheck2, Vote, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { invalidateGovernance, type Onboarding } from "@/lib/governance-queries";
import { cycleEndLabelDate, onboardingStep } from "@/lib/governance";
import { errorMessage, formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export function FirstAccessGate({ data }: { data: Onboarding }) {
  const step = onboardingStep(data);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-6 text-center">
        <p className="text-sm font-medium text-muted-foreground">{data.group_name}</p>
        <h1 className="mt-1 text-2xl font-bold text-foreground">Antes de entrar no grupo</h1>
        <p className="mt-2 text-sm text-muted-foreground">Conclua estes passos uma vez. Os seus dados de cadastro já foram preenchidos pela direção.</p>
      </div>
      <ol className="mb-5 flex items-center justify-center gap-2 text-xs font-medium text-muted-foreground" aria-label="Progresso do primeiro acesso">
        <Step number={1} label="Notificações" active={step === "notificacoes"} done={step !== "notificacoes"} />
        <Step number={2} label="Votos" active={step === "votos"} done={step === "termos" || step === "concluido"} />
        <Step number={3} label="Termos" active={step === "termos"} done={step === "concluido"} />
      </ol>
      {step === "notificacoes" ? <NotificationStep groupId={data.group_id} /> : null}
      {step === "votos" ? <CycleVoteForm groupId={data.group_id} memberId={data.member_id} /> : null}
      {step === "termos" ? <TermsStep data={data} /> : null}
    </main>
  );
}

function Step({ number, label, active, done }: { number: number; label: string; active: boolean; done: boolean }) {
  return (
    <li className={`flex items-center gap-1.5 ${active ? "text-foreground" : ""}`}>
      <span className={`grid size-6 place-items-center rounded-full border ${active ? "border-primary bg-primary text-primary-foreground" : done ? "border-primary text-primary" : ""}`}>
        {done ? <Check className="size-3.5" /> : number}
      </span>
      <span className="hidden sm:inline">{label}</span>
    </li>
  );
}

function NotificationStep({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (allow: boolean) => {
      let choice = allow ? "permitidas" : "nao_permitidas";
      if (allow) {
        if (!("Notification" in window)) {
          choice = "indisponivel";
        } else {
          try {
            const permission = await window.Notification.requestPermission();
            choice = permission === "granted" ? "permitidas" : "nao_permitidas";
          } catch {
            choice = "indisponivel";
          }
        }
      }
      const { error } = await supabase.rpc("set_my_notification_preference", { _group_id: groupId, _choice: choice });
      if (error) throw error;
      return choice;
    },
    onSuccess: (choice) => {
      if (choice === "indisponivel") toast.info("Este navegador não permite notificações. A sua escolha ficou registada.");
      invalidateGovernance(qc, groupId);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-6 text-center sm:p-8">
      <span className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-secondary text-secondary-foreground"><Bell /></span>
      <h2 className="text-lg font-bold">Permite receber notificações push?</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        A sua escolha fica registada. Nesta fase, os avisos aparecem dentro do aplicativo; as notificações push serão ativadas na fase própria.
      </p>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
        <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}><X /> Agora não</Button>
        <Button disabled={save.isPending} onClick={() => save.mutate(true)}><Bell /> Permitir notificações</Button>
      </div>
    </Card>
  );
}

export function CycleVoteForm({ groupId, memberId, onSaved }: { groupId: string; memberId: string; onSaved?: () => void }) {
  const qc = useQueryClient();
  const [above, setAbove] = useState("");
  const [nonMembers, setNonMembers] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("submit_my_cycle_votes", {
        _group_id: groupId,
        _above_savings: above === "sim",
        _non_members: nonMembers === "sim",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Votos registados para este ciclo da poupança.");
      invalidateGovernance(qc, groupId, memberId);
      onSaved?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  function submit() {
    if (!above || !nonMembers) { toast.error("Responda “Sim” ou “Não” às duas votações."); return; }
    save.mutate();
  }
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Vote /> Os seus votos neste ciclo</h2>
      <p className="mt-2 text-sm text-muted-foreground">Os votos duram até ao fim do ciclo da poupança e só podem ser mudados no ciclo seguinte.</p>
      <div className="mt-5 space-y-5">
        <VoteQuestion
          id="above"
          label="Aceita que um membro possa levar emprestado um valor superior ao que já poupou?"
          value={above}
          onChange={setAbove}
        />
        <VoteQuestion id="non-members" label="Aceita empréstimos a pessoas que não são membros do grupo?" value={nonMembers} onChange={setNonMembers} />
      </div>
      <Button className="mt-6 w-full" disabled={save.isPending} onClick={submit}>{save.isPending ? "A registar…" : "Registar os dois votos"}</Button>
    </Card>
  );
}

function VoteQuestion({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-foreground">{label}</legend>
      <RadioGroup id={id} value={value} onValueChange={onChange} className="grid grid-cols-2 gap-2">
        {["sim", "nao"].map((v) => (
          <Label key={v} className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-3 text-sm font-medium">
            <RadioGroupItem value={v} aria-label={`${label} ${v === "sim" ? "Sim" : "Não"}`} /> {v === "sim" ? "Sim" : "Não"}
          </Label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

function TermsStep({ data }: { data: Onboarding }) {
  const qc = useQueryClient();
  const [declined, setDeclined] = useState(false);
  const accept = useMutation({
    mutationFn: async () => {
      if (!data.terms_version_id) throw new Error("A direção ainda não publicou os termos.");
      const { error } = await supabase.rpc("accept_initial_terms", { _group_id: data.group_id, _version_id: data.terms_version_id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Termos aceites. O primeiro acesso foi concluído.");
      invalidateGovernance(qc, data.group_id, data.member_id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold"><FileCheck2 /> Termos e condições</h2>
      {data.vote_cycle_ends_at ? <p className="mt-2 text-xs text-muted-foreground">Os seus votos valem até {formatDate(cycleEndLabelDate(data.vote_cycle_ends_at))}.</p> : null}
      {data.terms_version_id ? (
        <>
          <p className="mt-4 text-sm font-semibold">Versão {data.terms_version}</p>
          <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 text-sm leading-6">{data.terms_content}</div>
          {declined ? <p className="mt-4 rounded-lg border border-gold/50 bg-gold/10 p-3 text-sm">Sem aceitar os termos, não pode entrar nem ser contado como membro. Pode sair da conta ou ler novamente e aceitar.</p> : null}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setDeclined(true)}><X /> Não aceito</Button>
            <Button disabled={accept.isPending} onClick={() => accept.mutate()}><Check /> {accept.isPending ? "A confirmar…" : "Aceito os termos"}</Button>
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          A direção ainda não publicou os termos e condições. Aguarde a publicação; até aceitar, o seu acesso continua pendente.
        </div>
      )}
    </Card>
  );
}
