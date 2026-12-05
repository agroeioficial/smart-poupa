import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { Bell, Clock, HeartHandshake, Lock, Pencil, Plus, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  beneficiaryHistoryQuery,
  beneficiaryQuery,
  collectiveMembersQuery,
  collectiveProfilesQuery,
  groupEventsQuery,
  type CollectiveProfile,
} from "@/lib/queries";
import {
  BENEFICIARY_DOCUMENTS,
  RELATION_TYPES,
  type BeneficiaryDocument,
  type RelationType,
} from "@/lib/roles";
import { collectiveEligibleMembersQuery, collectiveRequestsQuery, invalidateGovernance, type CollectiveRequest } from "@/lib/governance-queries";
import { collectiveVoteStage, COLLECTIVE_STATUS_LABEL } from "@/lib/governance";
import { errorMessage, formatDate, formatDateTime } from "@/lib/format";
import { useInvalidateMembers } from "@/components/app/MemberDialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";

const docLabel = (t: string) => BENEFICIARY_DOCUMENTS[t as BeneficiaryDocument] ?? t;
const relLabel = (t: string) => RELATION_TYPES[t as RelationType] ?? t;

/* ===================== Ecrã de espera ===================== */

export function WaitingApproval({ groupName }: { groupName: string }) {
  return (
    <Card className="mx-auto max-w-lg p-6 text-center sm:p-8">
      <span className="mx-auto mb-4 inline-flex size-12 items-center justify-center rounded-full bg-gold/20 text-warning-foreground">
        <Lock className="size-5" />
      </span>
      <h2 className="text-lg font-bold text-foreground">A aguardar aprovação da direção</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        A sua conta no grupo <strong className="text-foreground">{groupName}</strong> está criada. Assim que todos os
        administradores aprovarem a sua entrada, terá acesso ao grupo.
      </p>
      <p className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Clock className="size-3.5" /> Não precisa de fazer mais nada.
      </p>
    </Card>
  );
}

/* ===================== Avisos do grupo ===================== */

export function GroupEventsCard({ groupId }: { groupId: string }) {
  const { data, isLoading } = useQuery(groupEventsQuery(groupId));
  if (isLoading) return <Skeleton className="h-24 rounded-xl" />;
  if (!data?.length) return null;
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 font-semibold text-foreground">
        <Bell className="size-4 text-muted-foreground" /> Novidades do grupo
      </h2>
      <ul className="mt-3 divide-y text-sm">
        {data.map((e) => (
          <li key={e.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {e.kind === "membro_admitido" ? <><strong className="font-semibold text-foreground">{e.member_name}</strong> foi admitido(a) no grupo.</> : e.member_name}
            </span>
            <span className="text-xs text-muted-foreground">{formatDateTime(e.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ===================== Beneficiário por morte ===================== */

const beneficiarySchema = z.object({
  full_name: z.string().trim().min(3, "Indique o nome completo do beneficiário.").max(120),
  relationship: z.string().trim().min(2, "Indique a relação ou parentesco.").max(60),
  phone: z.string().trim().min(6, "Indique o contacto telefónico.").max(30),
  document_type: z.enum(["bi", "cedula", "cartao_eleitor", "carta_conducao", "passaporte"], {
    message: "Escolha o tipo de documento.",
  }),
  document_number: z.string().trim().min(2, "Indique o número do documento.").max(40),
});

/** Cartão do próprio membro: indicar ou alterar o beneficiário (sem aprovação, fica no histórico). */
export function MyBeneficiaryCard({ memberId }: { memberId: string }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery(beneficiaryQuery(memberId));
  const [open, setOpen] = useState(false);
  const [docType, setDocType] = useState<string>("");

  const save = useMutation({
    mutationFn: async (v: z.infer<typeof beneficiarySchema>) => {
      const { error } = await supabase.rpc("set_my_beneficiary", {
        _member_id: memberId,
        _full_name: v.full_name,
        _relationship: v.relationship,
        _phone: v.phone,
        _document_type: v.document_type,
        _document_number: v.document_number,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Beneficiário guardado.");
      qc.invalidateQueries({ queryKey: ["beneficiary", memberId] });
      qc.invalidateQueries({ queryKey: ["beneficiary-history", memberId] });
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = beneficiarySchema.safeParse({ ...Object.fromEntries(new FormData(e.currentTarget)), document_type: docType });
    if (!parsed.success) { toast.error(parsed.error.issues[0]?.message ?? "Dados inválidos."); return; }
    save.mutate(parsed.data);
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold text-foreground">
          <HeartHandshake className="size-4 text-muted-foreground" /> Beneficiário por morte
        </h2>
        <Badge variant="outline" className="gap-1"><Lock className="size-3" /> Confidencial</Badge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Pessoa com direito a resgatar a sua poupança em caso de falecimento. Só a direção do grupo vê estes dados.
      </p>
      {isLoading ? (
        <Skeleton className="mt-4 h-16" />
      ) : data ? (
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Nome</dt><dd className="text-right font-medium">{data.full_name}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Relação</dt><dd className="font-medium">{data.relationship}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Atualizado</dt><dd className="font-medium">{formatDate(data.updated_at)}</dd></div>
        </dl>
      ) : (
        <p className="mt-4 rounded-md border border-dashed p-3 text-sm text-muted-foreground">Ainda não indicou um beneficiário.</p>
      )}
      <Button
        variant="outline"
        className="mt-4 w-full"
        onClick={() => { setDocType(data?.document_type ?? ""); setOpen(true); }}
      >
        {data ? <><Pencil /> Alterar beneficiário</> : <><Plus /> Indicar beneficiário</>}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Beneficiário por morte</DialogTitle>
            <DialogDescription>Não precisa de aprovação. Cada alteração fica registada em histórico, sob sigilo.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-3" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="b-name">Nome completo *</Label>
              <Input id="b-name" name="full_name" maxLength={120} defaultValue={data?.full_name ?? ""} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="b-rel">Relação / parentesco *</Label>
                <Input id="b-rel" name="relationship" maxLength={60} placeholder="Ex.: Filha" defaultValue={data?.relationship ?? ""} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-phone">Contacto telefónico *</Label>
                <Input id="b-phone" name="phone" type="tel" maxLength={30} defaultValue={data?.phone ?? ""} />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Tipo de documento *</Label>
                <Select value={docType} onValueChange={setDocType}>
                  <SelectTrigger aria-label="Tipo de documento"><SelectValue placeholder="Escolher" /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(BENEFICIARY_DOCUMENTS).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-doc">Número do documento *</Label>
                <Input id="b-doc" name="document_number" maxLength={40} defaultValue={data?.document_number ?? ""} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={save.isPending}>{save.isPending ? "A guardar…" : "Guardar"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** Consulta pela direção (só leitura), dentro dos dados do membro. */
export function BeneficiaryAdminView({ memberId }: { memberId: string }) {
  const { data, isLoading } = useQuery(beneficiaryQuery(memberId));
  const history = useQuery(beneficiaryHistoryQuery(memberId));
  return (
    <div className="rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="mb-2 flex items-center gap-1.5 font-semibold text-foreground">
        <Lock className="size-3.5" /> Beneficiário por morte (sigiloso)
      </p>
      {isLoading ? (
        <Skeleton className="h-12" />
      ) : data ? (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <div><dt className="text-xs text-muted-foreground">Nome</dt><dd>{data.full_name}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Relação</dt><dd>{data.relationship}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Contacto</dt><dd>{data.phone}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Documento</dt><dd>{docLabel(data.document_type)} · {data.document_number}</dd></div>
        </dl>
      ) : (
        <p className="text-muted-foreground">O membro ainda não indicou beneficiário.</p>
      )}
      {(history.data?.length ?? 0) > 1 ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">Histórico ({history.data!.length} registos)</summary>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {history.data!.map((h) => (
              <li key={h.id}>{formatDateTime(h.created_at)} — {h.full_name} ({h.relationship}, {docLabel(h.document_type)})</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/* ===================== Perfis coletivos ===================== */

export function CollectiveProfilesSection({ groupId, manage, admin, memberId }: { groupId: string; manage: boolean; admin: boolean; memberId: string }) {
  const { data, isLoading } = useQuery(collectiveProfilesQuery(groupId));
  const requests = useQuery(collectiveRequestsQuery(groupId));
  const [viewing, setViewing] = useState<CollectiveProfile | null>(null);
  const [editing, setEditing] = useState<CollectiveProfile | "new" | null>(null);
  if (isLoading || requests.isLoading) return <Skeleton className="mb-6 h-20 rounded-xl" />;
  if (!data?.length && !manage && !requests.data?.length) return null;
  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Perfis coletivos</h2>
        {manage ? (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}><Plus /> Novo perfil</Button>
        ) : null}
      </div>
      {!data?.length && manage ? (
        <Card className="p-4 text-sm text-muted-foreground">
          Ainda não há perfis coletivos. Um perfil (ex.: família, amigos) conta como uma única cota no grupo.
        </Card>
      ) : !data?.length ? null : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((p) => (
            <Card key={p.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{p.name}</p>
                  <p className="text-xs text-muted-foreground">{relLabel(p.relation_type)} · uma cota</p>
                </div>
                <Badge variant="secondary" className="shrink-0 gap-1"><Users className="size-3" /> {p.member_count}</Badge>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setViewing(p)}>Ver integrantes</Button>
                {manage ? (
                  <Button size="icon" variant="ghost" aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}><Pencil /></Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}
      <CollectiveRequestsSection groupId={groupId} requests={requests.data ?? []} admin={admin} memberId={memberId} />
      <CollectiveMembersDialog groupId={groupId} profile={viewing} onClose={() => setViewing(null)} />
      {manage && editing === "new" ? <ProposeCollectiveDialog groupId={groupId} open onClose={() => setEditing(null)} /> : null}
      {manage && editing !== "new" ? <ProfileFormDialog groupId={groupId} profile={editing} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function CollectiveMembersDialog({ groupId, profile, onClose }: { groupId: string; profile: CollectiveProfile | null; onClose: () => void }) {
  const { data, isLoading } = useQuery({ ...collectiveMembersQuery(groupId, profile?.id ?? ""), enabled: !!profile });
  return (
    <Dialog open={!!profile} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{profile?.name}</DialogTitle>
          <DialogDescription>
            {profile ? `${relLabel(profile.relation_type)} · ${profile.member_count} ${profile.member_count === 1 ? "integrante" : "integrantes"} · conta como uma cota` : null}
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <Skeleton className="h-20" />
        ) : !data?.length ? (
          <p className="text-sm text-muted-foreground">Ainda sem integrantes ativos.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.map((m) => (
              <li key={m.id} className="px-3 py-2 text-sm">
                <p className="font-medium text-foreground">{m.full_name}</p>
                <p className="text-xs text-muted-foreground">{[m.phone, m.profession].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProfileFormDialog({ groupId, profile, onClose }: { groupId: string; profile: CollectiveProfile | null; onClose: () => void }) {
  const invalidate = useInvalidateMembers(groupId);
  const [relation, setRelation] = useState<string>("");
  const save = useMutation({
    mutationFn: async (v: { name: string; relation: string }) => {
      const { error } = await supabase.rpc("update_collective_profile", { _profile_id: profile!.id, _name: v.name, _relation_type: v.relation });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Perfil atualizado."); invalidate(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) { toast.error("Indique o nome do perfil."); return; }
    if (!relation) { toast.error("Escolha o tipo de relação."); return; }
    save.mutate({ name, relation });
  }
  return (
    <Dialog open={!!profile} onOpenChange={(o) => { if (!o) onClose(); else setRelation(profile?.relation_type ?? ""); }}>
      <DialogContent className="sm:max-w-md" onOpenAutoFocus={() => setRelation(profile?.relation_type ?? "")}>
        <DialogHeader><DialogTitle>Editar perfil coletivo</DialogTitle><DialogDescription>A composição já aprovada não muda nesta janela.</DialogDescription></DialogHeader>
        <form key={profile?.id} onSubmit={onSubmit} className="space-y-3" noValidate>
          <div className="space-y-1.5"><Label htmlFor="cp-name">Nome do perfil *</Label><Input id="cp-name" name="name" maxLength={120} defaultValue={profile?.name ?? ""} /></div>
          <div className="space-y-1.5"><Label>Tipo de relação *</Label><Select value={relation} onValueChange={setRelation}><SelectTrigger aria-label="Tipo de relação"><SelectValue placeholder="Escolher" /></SelectTrigger><SelectContent>{Object.entries(RELATION_TYPES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={save.isPending}>Guardar</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProposeCollectiveDialog({ groupId, open, onClose }: { groupId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const eligible = useQuery(collectiveEligibleMembersQuery(groupId));
  const [relation, setRelation] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: async (name: string) => {
      const { error } = await supabase.rpc("propose_collective_profile", { _group_id: groupId, _name: name, _relation_type: relation, _member_ids: selected });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Proposta enviada. Todos os integrantes devem aprovar antes da direção."); invalidateGovernance(qc, groupId); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2 || !relation) { toast.error("Indique o nome e o tipo de relação."); return; }
    if (selected.length < 2) { toast.error("Escolha pelo menos dois integrantes."); return; }
    save.mutate(name);
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-lg">
        <DialogHeader><DialogTitle>Propor perfil coletivo</DialogTitle><DialogDescription>O perfil só será criado depois de todos os integrantes aprovarem e a direção decidir pela regra normal.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="min-h-0 space-y-4 overflow-y-auto" noValidate>
          <div className="space-y-1.5"><Label htmlFor="cp-new-name">Nome do perfil *</Label><Input id="cp-new-name" name="name" maxLength={120} placeholder="Ex.: Família Silva" /></div>
          <div className="space-y-1.5"><Label>Tipo de relação *</Label><Select value={relation} onValueChange={setRelation}><SelectTrigger aria-label="Tipo de relação"><SelectValue placeholder="Escolher" /></SelectTrigger><SelectContent>{Object.entries(RELATION_TYPES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>
          <fieldset className="space-y-2"><legend className="text-sm font-medium">Integrantes propostos *</legend>{eligible.isLoading ? <Skeleton className="h-24" /> : !eligible.data?.length ? <p className="text-sm text-muted-foreground">Não há membros ativos disponíveis sem perfil coletivo.</p> : <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-2">{eligible.data.map((m) => <label key={m.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted/60"><Checkbox checked={selected.includes(m.id)} onCheckedChange={(c) => setSelected((old) => c ? [...old, m.id] : old.filter((id) => id !== m.id))} />{m.full_name}</label>)}</div>}</fieldset>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={save.isPending}>{save.isPending ? "A enviar…" : "Enviar para aprovação"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CollectiveRequestsSection({ groupId, requests, admin, memberId }: { groupId: string; requests: CollectiveRequest[]; admin: boolean; memberId: string }) {
  const [voting, setVoting] = useState<CollectiveRequest | null>(null);
  if (!requests.length) return null;
  return (
    <div className="mt-4 space-y-3">
      <h3 className="text-sm font-semibold">Propostas de perfis coletivos</h3>
      {requests.map((r) => {
        const stage = collectiveVoteStage(r.status);
        const eligible = stage === "integrantes" ? r.members.some((m) => m.member_id === memberId) : stage === "direcao" && admin;
        const voted = !!stage && r.votes.some((v) => v.stage === stage && v.voter_member_id === memberId);
        return (
          <Card key={r.id} className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">{relLabel(r.relation_type)} · {r.members.length} integrantes</p></div>
              <Badge variant={r.status === "aprovado" ? "secondary" : r.status === "rejeitado" ? "destructive" : "gold"}>{COLLECTIVE_STATUS_LABEL[r.status]}</Badge>
            </div>
            <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">{r.members.map((m) => { const vote = r.votes.find((v) => v.stage === "integrantes" && v.voter_member_id === m.member_id); return <li key={m.member_id}>{m.full_name} <span className="text-xs text-muted-foreground">— {vote?.vote === "aprovado" ? "aprovou" : vote?.vote === "rejeitado" ? "rejeitou" : "por votar"}</span></li>; })}</ul>
            {r.rejection_reason ? <p className="mt-3 rounded-md bg-muted/50 p-2 text-sm">Motivo da rejeição: {r.rejection_reason}</p> : null}
            {eligible && !voted ? <Button className="mt-3" size="sm" onClick={() => setVoting(r)}>Votar nesta proposta</Button> : voted && stage ? <p className="mt-3 text-xs text-muted-foreground">O seu voto nesta etapa já foi registado.</p> : null}
          </Card>
        );
      })}
      <CollectiveVoteDialog groupId={groupId} request={voting} onClose={() => setVoting(null)} />
    </div>
  );
}

function CollectiveVoteDialog({ groupId, request, onClose }: { groupId: string; request: CollectiveRequest | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const vote = useMutation({
    mutationFn: async (approve: boolean) => {
      const { data, error } = await supabase.rpc("vote_collective_profile_request", { _request_id: request!.id, _approve: approve, _reason: reason });
      if (error) throw error;
      return data;
    },
    onSuccess: (state) => {
      toast.success(state === "aprovado" ? "Perfil coletivo criado com uma cota única." : state === "rejeitado" ? "Proposta rejeitada." : state === "pendente_direcao" ? "Todos os integrantes aprovaram. Segue para a direção." : "Voto registado.");
      invalidateGovernance(qc, groupId); setReason(""); onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Votar em {request?.name}</DialogTitle><DialogDescription>{request?.status === "pendente_integrantes" ? "A sua aprovação é necessária como integrante. Uma rejeição encerra a proposta." : "A direção decide pela regra normal: um, dois ou três cargos principais."}</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label htmlFor="collective-reason">Motivo (obrigatório para rejeitar)</Label><Textarea id="collective-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancelar</Button><Button variant="destructive" disabled={vote.isPending} onClick={() => reason.trim().length >= 3 ? vote.mutate(false) : toast.error("Indique o motivo da rejeição.")}>Rejeitar</Button><Button disabled={vote.isPending} onClick={() => vote.mutate(true)}>Aprovar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
