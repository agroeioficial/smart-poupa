import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { FilePenLine, Lightbulb, MessageSquareText, RotateCcw, Vote } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useGroupAccess } from "@/lib/use-group-access";
import { isAdmin } from "@/lib/roles";
import { errorMessage, formatDateTime } from "@/lib/format";
import { cycleEndLabelDate, voteIsCurrent } from "@/lib/governance";
import { invalidateGovernance, myCycleVotesQuery, termResponsesQuery, termSuggestionsQuery, termsQuery, type TermsVersion } from "@/lib/governance-queries";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { CycleVoteForm } from "@/components/app/FirstAccessGate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/grupo/$groupId/termos")({
  head: () => ({
    meta: [
      { title: "Termos do grupo — SMART POUPA" },
      { name: "description", content: "Termos, votos do ciclo, revisões e sugestões do grupo de poupança." },
      { property: "og:title", content: "Termos do grupo — SMART POUPA" },
      { property: "og:description", content: "Consulte os termos e participe nas revisões do grupo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  const { groupId } = Route.useParams();
  const { user } = Route.useRouteContext();
  const { membership, roles } = useGroupAccess(user.id, groupId);
  const admin = isAdmin(roles);
  const terms = useQuery(termsQuery(groupId));
  const responses = useQuery(termResponsesQuery(groupId));
  const suggestions = useQuery(termSuggestionsQuery(groupId));
  const [publishing, setPublishing] = useState(false);
  const [disagreeing, setDisagreeing] = useState(false);
  const current = terms.data?.find((v) => v.status === "vigente") ?? null;
  const myResponse = current && membership ? responses.data?.find((r) => r.terms_version_id === current.id && r.member_id === membership.id) : undefined;

  if (!membership) return null;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Termos do grupo"
        description="Consulte as condições, registe os seus votos do ciclo e participe nas revisões."
        actions={admin ? <Button onClick={() => setPublishing(true)}><FilePenLine /> {current ? "Rever termos" : "Publicar termos"}</Button> : null}
      />

      <CycleVotesCard groupId={groupId} memberId={membership.id} />

      {terms.isLoading ? <Skeleton className="h-72 rounded-xl" /> : current ? (
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">Versão {current.version_number}</h2>
              <p className="text-xs text-muted-foreground">Publicada em {formatDateTime(current.created_at)}</p>
            </div>
            {current.review_state === "em_revisao" ? <Badge variant="gold">Revisão em análise</Badge> : <Badge variant="secondary">Vigente</Badge>}
          </div>
          <div className="mt-5 whitespace-pre-wrap rounded-lg border bg-muted/20 p-4 text-sm leading-7 text-foreground">{current.content}</div>

          {current.review_state === "em_revisao" && !myResponse ? (
            <div className="mt-5 rounded-lg border border-gold/50 bg-gold/10 p-4">
              <p className="text-sm font-semibold">Concorda com esta revisão?</p>
              <p className="mt-1 text-xs text-muted-foreground">Se não concordar, continua a usar o grupo. O seu motivo será visto apenas pela direção.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <AgreeButton groupId={groupId} versionId={current.id} />
                <Button variant="outline" onClick={() => setDisagreeing(true)}>Não concordo</Button>
              </div>
            </div>
          ) : myResponse && current.review_state === "em_revisao" ? (
            <p className="mt-4 text-sm text-muted-foreground">A sua resposta: <strong className="text-foreground">{myResponse.decision === "concordo" ? "Concordo" : "Não concordo"}</strong>. A direção vai analisar os motivos.</p>
          ) : null}

          {admin && current.review_state === "em_revisao" ? <ReviewDecision groupId={groupId} version={current} onAdjust={() => setPublishing(true)} /> : null}
        </Card>
      ) : (
        <EmptyState title="A direção ainda não publicou os termos">
          {admin ? "Use “Publicar termos” para criar a versão inicial. O texto-base pendente da AGROEI não foi preenchido automaticamente." : "Aguarde a publicação pela direção."}
        </EmptyState>
      )}

      {admin && current ? <FeedbackCard version={current} responses={responses.data ?? []} /> : null}
      <SuggestionsCard groupId={groupId} admin={admin} suggestions={suggestions.data ?? []} />
      {(terms.data?.length ?? 0) > 1 ? <VersionHistory versions={terms.data ?? []} /> : null}

      {admin ? <PublishTermsDialog groupId={groupId} current={current} open={publishing} onOpenChange={setPublishing} /> : null}
      {current ? <DisagreeDialog groupId={groupId} version={current} open={disagreeing} onOpenChange={setDisagreeing} /> : null}
    </div>
  );
}

function CycleVotesCard({ groupId, memberId }: { groupId: string; memberId: string }) {
  const votes = useQuery(myCycleVotesQuery(memberId));
  const latest = votes.data?.[0];
  const current = voteIsCurrent(latest?.cycle_ends_at ?? null);
  if (votes.isLoading) return <Skeleton className="h-40 rounded-xl" />;
  if (!latest || !current) return <CycleVoteForm groupId={groupId} memberId={memberId} />;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Vote className="size-4" /> Os meus votos neste ciclo</h2>
          <p className="mt-1 text-xs text-muted-foreground">Válidos até {new Date(cycleEndLabelDate(latest.cycle_ends_at)).toLocaleDateString("pt-MZ")}. Só pode mudar no próximo ciclo.</p>
        </div>
        <Badge variant="secondary">Registados</Badge>
      </div>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-lg border p-3"><dt className="text-muted-foreground">Empréstimo acima da poupança</dt><dd className="mt-1 font-semibold">{latest.allow_above_savings ? "Aceito" : "Não aceito"}</dd></div>
        <div className="rounded-lg border p-3"><dt className="text-muted-foreground">Empréstimos a não membros</dt><dd className="mt-1 font-semibold">{latest.allow_non_members ? "Aceito" : "Não aceito"}</dd></div>
      </dl>
    </Card>
  );
}

function AgreeButton({ groupId, versionId }: { groupId: string; versionId: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("respond_group_terms", { _version_id: versionId, _agree: true });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Concordância registada."); invalidateGovernance(qc, groupId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "A registar…" : "Concordo"}</Button>;
}

function DisagreeDialog({ groupId, version, open, onOpenChange }: { groupId: string; version: TermsVersion; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("respond_group_terms", { _version_id: version.id, _agree: false, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("O seu motivo foi enviado apenas à direção. O seu acesso continua ativo.");
      setReason(""); onOpenChange(false); invalidateGovernance(qc, groupId);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Não concordo com a versão {version.version_number}</DialogTitle><DialogDescription>Explique o motivo. Esta informação fica visível apenas aos administradores.</DialogDescription></DialogHeader>
        <Label htmlFor="disagree-reason">Por que não concorda? *</Label>
        <Textarea id="disagree-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} maxLength={1000} />
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button><Button disabled={save.isPending} onClick={() => reason.trim().length >= 3 ? save.mutate() : toast.error("Explique o motivo.")}>Enviar à direção</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PublishTermsDialog({ groupId, current, open, onOpenChange }: { groupId: string; current: TermsVersion | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [content, setContent] = useState("");
  useEffect(() => { if (open) setContent(current?.content ?? ""); }, [open, current]);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("publish_group_terms", { _group_id: groupId, _content: content });
      if (error) throw error;
    },
    onSuccess: () => { toast.success(current ? "Revisão publicada e membros notificados dentro do aplicativo." : "Versão inicial publicada."); setContent(""); onOpenChange(false); invalidateGovernance(qc, groupId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-2xl">
        <DialogHeader><DialogTitle>{current ? `Rever a versão ${current.version_number}` : "Publicar a versão inicial"}</DialogTitle><DialogDescription>{current ? "A revisão fica vigente e os membros poderão concordar ou explicar o desacordo." : "Escreva os termos do grupo. Não foi inserido texto-base automático."}</DialogDescription></DialogHeader>
        <div className="min-h-0 space-y-2 overflow-y-auto py-1">
          <Label htmlFor="terms-content">Termos e condições *</Label>
          <Textarea id="terms-content" value={content} onChange={(e) => setContent(e.target.value)} rows={16} maxLength={50000} placeholder="Escreva aqui os termos e condições do grupo." />
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button><Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "A publicar…" : current ? "Publicar revisão" : "Publicar"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewDecision({ groupId, version, onAdjust }: { groupId: string; version: TermsVersion; onAdjust: () => void }) {
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: async (decision: "manter" | "retirar") => {
      const { error } = await supabase.rpc("review_group_terms", { _version_id: version.id, _decision: decision });
      if (error) throw error;
    },
    onSuccess: (_, decision) => { toast.success(decision === "manter" ? "Revisão mantida." : "Revisão retirada e versão anterior reposta."); invalidateGovernance(qc, groupId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="mt-5 border-t pt-4">
      <p className="text-sm font-semibold">Decisão da direção</p>
      <p className="mt-1 text-xs text-muted-foreground">Leia os motivos abaixo e decida manter, ajustar ou retirar esta revisão.</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => decide.mutate("manter")} disabled={decide.isPending}>Manter revisão</Button><Button size="sm" variant="outline" onClick={onAdjust}>Ajustar texto</Button><Button size="sm" variant="outline" onClick={() => decide.mutate("retirar")} disabled={decide.isPending}><RotateCcw /> Retirar revisão</Button></div>
    </div>
  );
}

function FeedbackCard({ version, responses }: { version: TermsVersion; responses: { id: string; terms_version_id: string; member_name: string; decision: string; reason: string | null; created_at: string }[] }) {
  const rows = responses.filter((r) => r.terms_version_id === version.id);
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 font-semibold"><MessageSquareText className="size-4" /> Respostas à versão {version.version_number}</h2>
      <p className="mt-1 text-xs text-muted-foreground">Visível apenas à direção.</p>
      {!rows.length ? <p className="mt-4 text-sm text-muted-foreground">Ainda não há respostas.</p> : <ul className="mt-3 divide-y">{rows.map((r) => <li key={r.id} className="py-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.member_name}</strong><Badge variant={r.decision === "concordo" ? "secondary" : "gold"}>{r.decision === "concordo" ? "Concorda" : "Não concorda"}</Badge></div>{r.reason ? <p className="mt-2 rounded-md bg-muted/50 p-3 text-muted-foreground">{r.reason}</p> : null}</li>)}</ul>}
    </Card>
  );
}

function SuggestionsCard({ groupId, admin, suggestions }: { groupId: string; admin: boolean; suggestions: { id: string; member_name: string; suggestion: string; created_at: string }[] }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (suggestion: string) => {
      const { error } = await supabase.rpc("suggest_group_terms", { _group_id: groupId, _suggestion: suggestion });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Sugestão enviada à direção."); invalidateGovernance(qc, groupId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const value = String(new FormData(form).get("suggestion") ?? "");
    if (value.trim().length < 10) { toast.error("Escreva uma sugestão com pelo menos 10 caracteres."); return; }
    save.mutate(value, { onSuccess: () => form.reset() });
  }
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 font-semibold"><Lightbulb className="size-4" /> Sugerir regras ou condições</h2>
      <form onSubmit={submit} className="mt-4 space-y-2"><Label htmlFor="term-suggestion">A sua sugestão</Label><Textarea id="term-suggestion" name="suggestion" rows={3} maxLength={2000} placeholder="Ex.: Proponho que…" /><Button type="submit" variant="outline" disabled={save.isPending}>{save.isPending ? "A enviar…" : "Enviar sugestão"}</Button></form>
      {suggestions.length ? <ul className="mt-5 divide-y border-t">{suggestions.map((s) => <li key={s.id} className="py-3 text-sm"><p>{s.suggestion}</p><p className="mt-1 text-xs text-muted-foreground">{admin ? `${s.member_name} · ` : ""}{formatDateTime(s.created_at)}</p></li>)}</ul> : null}
    </Card>
  );
}

function VersionHistory({ versions }: { versions: TermsVersion[] }) {
  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold">Versões anteriores</summary>
      <div className="mt-3 space-y-3">{versions.filter((v) => v.status !== "vigente").map((v) => <details key={v.id} className="rounded-lg border p-3"><summary className="cursor-pointer text-sm">Versão {v.version_number} · {v.status === "retirada" ? "retirada" : "substituída"}</summary><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{v.content}</p></details>)}</div>
    </details>
  );
}
