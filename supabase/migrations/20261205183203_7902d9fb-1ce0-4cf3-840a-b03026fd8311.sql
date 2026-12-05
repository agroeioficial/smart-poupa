drop policy if exists "collective_profile_requests_participant" on public.collective_profile_requests;
drop policy if exists "collective_profile_request_members_participant" on public.collective_profile_request_members;
drop policy if exists "collective_profile_request_votes_participant" on public.collective_profile_request_votes;
create policy "collective_profile_requests_participant" on public.collective_profile_requests for select to authenticated
using (exists (select 1 from public.collective_profile_request_members rm
               where rm.request_id = id and public.is_own_member((select auth.uid()), rm.member_id)));
create policy "collective_profile_request_members_participant" on public.collective_profile_request_members for select to authenticated
using (public.is_own_member((select auth.uid()), member_id));
create policy "collective_profile_request_votes_participant" on public.collective_profile_request_votes for select to authenticated
using (exists (select 1 from public.collective_profile_request_members rm
               where rm.request_id = request_id and public.is_own_member((select auth.uid()), rm.member_id)));
revoke execute on function public._collective_request_participant(uuid, uuid) from authenticated;
drop function public._collective_request_participant(uuid, uuid);

create index collective_profile_request_members_group_idx on public.collective_profile_request_members(group_id);
create index collective_profile_request_votes_voter_idx on public.collective_profile_request_votes(voter_member_id);
create index collective_profile_requests_profile_idx on public.collective_profile_requests(profile_id);
create index collective_profile_requests_proposed_by_idx on public.collective_profile_requests(proposed_by);

drop policy if exists "member_onboarding_select_own" on public.member_onboarding;
create policy "member_onboarding_select_own" on public.member_onboarding for select to authenticated
using (public.is_own_member((select auth.uid()), member_id));
drop policy if exists "member_cycle_votes_select_own" on public.member_cycle_votes;
create policy "member_cycle_votes_select_own" on public.member_cycle_votes for select to authenticated
using (public.is_own_member((select auth.uid()), member_id));
drop policy if exists "group_terms_versions_select" on public.group_terms_versions;
create policy "group_terms_versions_select" on public.group_terms_versions for select to authenticated
using (public.is_active_member((select auth.uid()), group_id));
drop policy if exists "group_terms_responses_select" on public.group_terms_responses;
create policy "group_terms_responses_select" on public.group_terms_responses for select to authenticated
using (public.is_own_member((select auth.uid()), member_id) or public.is_group_admin((select auth.uid()), group_id));
drop policy if exists "group_term_suggestions_select" on public.group_term_suggestions;
create policy "group_term_suggestions_select" on public.group_term_suggestions for select to authenticated
using (public.is_own_member((select auth.uid()), member_id) or public.is_group_admin((select auth.uid()), group_id));
drop policy if exists "collective_profile_requests_admin" on public.collective_profile_requests;
create policy "collective_profile_requests_admin" on public.collective_profile_requests for select to authenticated
using (public.is_group_admin((select auth.uid()), group_id));
drop policy if exists "collective_profile_request_members_admin" on public.collective_profile_request_members;
create policy "collective_profile_request_members_admin" on public.collective_profile_request_members for select to authenticated
using (public.is_group_admin((select auth.uid()), group_id));
drop policy if exists "collective_profile_request_votes_admin" on public.collective_profile_request_votes;
create policy "collective_profile_request_votes_admin" on public.collective_profile_request_votes for select to authenticated
using (public.is_group_admin((select auth.uid()), group_id));
