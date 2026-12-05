import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { MemberStatus, RelationType, RequestState } from "./roles";

export type Onboarding = {
  member_id: string;
  group_id: string;
  group_name: string;
  member_status: MemberStatus;
  notification_choice: "permitidas" | "nao_permitidas" | "indisponivel" | null;
  notifications_answered_at: string | null;
  allow_above_savings: boolean | null;
  allow_non_members: boolean | null;
  vote_cycle_ends_at: string | null;
  terms_version_id: string | null;
  terms_version: number | null;
  terms_content: string | null;
  terms_accepted_at: string | null;
  completed_at: string | null;
  admission_approved: boolean;
};

export const myOnboardingQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["my-onboarding", groupId],
    queryFn: async (): Promise<Onboarding | null> => {
      const { data, error } = await supabase.rpc("my_onboarding", { _group_id: groupId }).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Onboarding | null;
    },
  });

export type CycleVote = {
  id: string;
  allow_above_savings: boolean;
  allow_non_members: boolean;
  cycle_started_at: string;
  cycle_ends_at: string;
  created_at: string;
};

export const myCycleVotesQuery = (memberId: string) =>
  queryOptions({
    queryKey: ["my-cycle-votes", memberId],
    queryFn: async (): Promise<CycleVote[]> => {
      const { data, error } = await supabase
        .from("member_cycle_votes")
        .select("id, allow_above_savings, allow_non_members, cycle_started_at, cycle_ends_at, created_at")
        .eq("member_id", memberId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

export type TermsVersion = {
  id: string;
  version_number: number;
  content: string;
  previous_version_id: string | null;
  status: "vigente" | "substituida" | "retirada";
  review_state: "em_revisao" | "mantida" | "retirada";
  created_at: string;
};

export const termsQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["group-terms", groupId],
    queryFn: async (): Promise<TermsVersion[]> => {
      const { data, error } = await supabase
        .from("group_terms_versions")
        .select("id, version_number, content, previous_version_id, status, review_state, created_at")
        .eq("group_id", groupId)
        .order("version_number", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TermsVersion[];
    },
  });

export type TermsResponse = {
  id: string;
  terms_version_id: string;
  member_id: string;
  member_name: string;
  decision: "concordo" | "nao_concordo";
  reason: string | null;
  created_at: string;
};

export const termResponsesQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["term-responses", groupId],
    queryFn: async (): Promise<TermsResponse[]> => {
      const { data, error } = await supabase
        .from("group_terms_responses")
        .select("id, terms_version_id, member_id, decision, reason, created_at, member:group_members(full_name)")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id,
        terms_version_id: r.terms_version_id,
        member_id: r.member_id,
        member_name: r.member?.full_name ?? "Membro",
        decision: r.decision,
        reason: r.reason,
        created_at: r.created_at,
      })) as TermsResponse[];
    },
  });

export type TermSuggestion = { id: string; member_id: string; member_name: string; suggestion: string; created_at: string };

export const termSuggestionsQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["term-suggestions", groupId],
    queryFn: async (): Promise<TermSuggestion[]> => {
      const { data, error } = await supabase
        .from("group_term_suggestions")
        .select("id, member_id, suggestion, created_at, member:group_members(full_name)")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((s) => ({
        id: s.id,
        member_id: s.member_id,
        member_name: s.member?.full_name ?? "Membro",
        suggestion: s.suggestion,
        created_at: s.created_at,
      }));
    },
  });

export type CollectiveRequest = {
  id: string;
  name: string;
  relation_type: RelationType;
  proposed_by: string;
  status: "pendente_integrantes" | "pendente_direcao" | "aprovado" | "rejeitado";
  rejection_reason: string | null;
  profile_id: string | null;
  created_at: string;
  members: { member_id: string; full_name: string }[];
  votes: { voter_member_id: string; voter_name: string; stage: "integrantes" | "direcao"; vote: "aprovado" | "rejeitado"; reason: string | null }[];
};

export const collectiveRequestsQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["collective-requests", groupId],
    queryFn: async (): Promise<CollectiveRequest[]> => {
      const { data, error } = await supabase
        .from("collective_profile_requests")
        .select(`id, name, relation_type, proposed_by, status, rejection_reason, profile_id, created_at,
          collective_profile_request_members(member_id, member:group_members(full_name)),
          collective_profile_request_votes(voter_member_id, stage, vote, reason, voter:group_members(full_name))`)
        .eq("group_id", groupId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        relation_type: r.relation_type as RelationType,
        proposed_by: r.proposed_by,
        status: r.status,
        rejection_reason: r.rejection_reason,
        profile_id: r.profile_id,
        created_at: r.created_at,
        members: (r.collective_profile_request_members ?? []).map((m) => ({ member_id: m.member_id, full_name: m.member?.full_name ?? "Integrante" })),
        votes: (r.collective_profile_request_votes ?? []).map((v) => ({
          voter_member_id: v.voter_member_id,
          voter_name: v.voter?.full_name ?? "Membro",
          stage: v.stage,
          vote: v.vote,
          reason: v.reason,
        })),
      })) as CollectiveRequest[];
    },
  });

export const collectiveEligibleMembersQuery = (groupId: string) =>
  queryOptions({
    queryKey: ["collective-eligible", groupId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("group_members")
        .select("id, full_name")
        .eq("group_id", groupId)
        .eq("status", "ativo")
        .is("collective_profile_id", null)
        .order("full_name")
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });

export function invalidateGovernance(queryClient: { invalidateQueries: (args: { queryKey: unknown[] }) => unknown }, groupId: string, memberId?: string) {
  void queryClient.invalidateQueries({ queryKey: ["my-onboarding", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["memberships"] });
  void queryClient.invalidateQueries({ queryKey: ["group-terms", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["term-responses", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["term-suggestions", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["collective-requests", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["collective-profiles", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["collective-eligible", groupId] });
  void queryClient.invalidateQueries({ queryKey: ["group-events", groupId] });
  if (memberId) void queryClient.invalidateQueries({ queryKey: ["my-cycle-votes", memberId] });
}

export type { RequestState };
