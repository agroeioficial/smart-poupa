create index loan_disbursements_creator_idx on public.loan_disbursements(created_by_member);

drop policy "loan_disbursements_select" on public.loan_disbursements;
create policy "loan_disbursements_select" on public.loan_disbursements for select to authenticated using (
  public.is_finance_admin((select auth.uid()), group_id) or public.is_own_member((select auth.uid()), member_id)
);

drop policy "loan_installments_select" on public.loan_installments;
create policy "loan_installments_select" on public.loan_installments for select to authenticated using (
  public.is_finance_admin((select auth.uid()), group_id) or public.is_own_member((select auth.uid()), member_id)
);