create policy "comprovativos_select_deposit_target" on storage.objects for select to authenticated using (
  bucket_id = 'comprovativos' and exists (
    select 1 from public.deposits d
    where d.receipt_path = name
      and ((d.member_id is not null and public.is_own_member((select auth.uid()), d.member_id))
        or (d.collective_profile_id is not null and public._in_collective((select auth.uid()), d.collective_profile_id))))
);