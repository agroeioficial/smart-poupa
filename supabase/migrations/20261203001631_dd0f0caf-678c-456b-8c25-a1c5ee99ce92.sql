create table public.loan_payments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id),
  group_id uuid not null references public.groups(id),
  member_id uuid not null,
  submitted_by uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  payment_date date not null,
  channel public.payment_channel not null,
  payment_account_id uuid references public.group_payment_accounts(id),
  transaction_ref text not null,
  receipt_path text not null unique,
  notes text,
  status text not null default 'pendente' check (status in ('pendente','aprovado','rejeitado')),
  reviewed_by uuid,
  reviewed_by_member uuid,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now()
);
create index loan_payments_loan_idx on public.loan_payments(loan_id);
create index loan_payments_group_idx on public.loan_payments(group_id);
grant select on public.loan_payments to authenticated;
grant all on public.loan_payments to service_role;
alter table public.loan_payments enable row level security;
create policy loan_payments_select on public.loan_payments for select to authenticated
using (public.is_finance_admin((select auth.uid()), group_id) or public.is_own_member((select auth.uid()), member_id));

create or replace function public._guard_loan_payment() returns trigger language plpgsql set search_path = public as $$
begin
  if public._purge_allowed() then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then raise exception 'Pagamentos não podem ser apagados.' using errcode = '42501'; end if;
  if old.status <> 'pendente' then raise exception 'Pagamentos já decididos não podem ser alterados.' using errcode = '42501'; end if;
  if new.loan_id <> old.loan_id or new.group_id <> old.group_id or new.member_id <> old.member_id
     or new.amount <> old.amount or new.payment_date <> old.payment_date or new.channel <> old.channel
     or new.transaction_ref <> old.transaction_ref or new.receipt_path <> old.receipt_path
     or new.submitted_by <> old.submitted_by or new.created_at <> old.created_at then
    raise exception 'Os dados do pagamento não podem ser alterados.' using errcode = '42501';
  end if;
  return new;
end; $$;
create trigger guard_loan_payment before update or delete on public.loan_payments
for each row execute function public._guard_loan_payment();

-- Saldo em dívida (mesma regra que loanStatement em src/lib/loans.ts).
create or replace function public._loan_balance(_loan_id uuid, _as_of date)
returns table(principal_due numeric, interest_due numeric, renewals int, last_due date)
language plpgsql stable security definer set search_path = public as $$
declare _l public.loans%rowtype; _d public.loan_disbursements%rowtype; _p numeric(14,2); _i numeric(14,2);
  _last date; _k int := 0; _next date; _pay record; _x numeric(14,2);
begin
  select * into _l from public.loans where id = _loan_id;
  select * into _d from public.loan_disbursements where loan_id = _loan_id;
  if _d.id is null then return; end if;
  _p := _d.amount; _i := _d.interest_total;
  select max(due_date) into _last from public.loan_installments where loan_id = _loan_id;
  _next := _last + make_interval(months => 1);
  for _pay in select amount, payment_date from public.loan_payments
              where loan_id = _loan_id and status = 'aprovado' and payment_date <= _as_of
              order by payment_date, created_at loop
    while _next < _pay.payment_date and _next <= _as_of loop
      if _p > 0 then _i := _i + round(_p * _l.interest_rate / 100, 2); _k := _k + 1; end if;
      _next := _last + make_interval(months => _k + 1);
      if _p = 0 then exit; end if;
    end loop;
    _x := least(_pay.amount, _i); _i := _i - _x;
    _p := greatest(_p - (_pay.amount - _x), 0);
  end loop;
  while _next <= _as_of and _p > 0 loop
    _i := _i + round(_p * _l.interest_rate / 100, 2); _k := _k + 1;
    _next := _last + make_interval(months => _k + 1);
  end loop;
  return query select _p, _i, _k, _last;
end; $$;

create or replace function public.loan_balance(_loan_id uuid)
returns table(principal_due numeric, interest_due numeric, renewals int, last_due date)
language plpgsql stable security definer set search_path = public as $$
declare _l public.loans%rowtype; _uid uuid := auth.uid();
begin
  select * into _l from public.loans where id = _loan_id;
  if _l.id is null or _uid is null or not (public.is_finance_admin(_uid, _l.group_id) or public.is_own_member(_uid, _l.member_id)) then
    raise exception 'Sem acesso a este empréstimo.' using errcode = '42501';
  end if;
  return query select * from public._loan_balance(_loan_id, current_date);
end; $$;

create or replace function public.submit_loan_payment(_loan_id uuid, _amount numeric, _payment_date date,
  _channel public.payment_channel, _payment_account_id uuid, _transaction_ref text, _receipt_path text, _notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _l public.loans%rowtype; _d public.loan_disbursements%rowtype;
  _acc public.group_payment_accounts%rowtype; _b record; _pending numeric; _id uuid;
begin
  select * into _l from public.loans where id = _loan_id for update;
  if _l.id is null or _uid is null or not public.is_own_member(_uid, _l.member_id)
     or not public.is_active_member(_uid, _l.group_id) then
    raise exception 'Só quem recebeu o empréstimo pode submeter pagamentos.' using errcode = '42501';
  end if;
  if _l.status not in ('desembolsado','em_pagamento','em_incumprimento') then
    raise exception 'Este empréstimo não tem dívida por pagar.' using errcode = '22023';
  end if;
  select * into _d from public.loan_disbursements where loan_id = _loan_id;
  if _amount is null or _amount <= 0 or _amount <> round(_amount, 2) then
    raise exception 'Indique um valor válido em MZN (até 2 casas decimais).' using errcode = '22023';
  end if;
  if _payment_date is null or _payment_date > current_date or _payment_date < _d.disbursement_date then
    raise exception 'A data do pagamento deve estar entre a entrega e hoje.' using errcode = '22023';
  end if;
  perform public._req(_transaction_ref, 'A referência da transação');
  perform public._req(_receipt_path, 'O comprovativo');
  if _payment_account_id is not null then
    select * into _acc from public.group_payment_accounts where id = _payment_account_id;
    if _acc.id is null or _acc.group_id <> _l.group_id or not _acc.active or _acc.channel <> _channel then
      raise exception 'A conta escolhida não é válida para este canal.' using errcode = '22023';
    end if;
  end if;
  if split_part(_receipt_path, '/', 1) <> _l.group_id::text or split_part(_receipt_path, '/', 2) <> _uid::text
     or not exists (select 1 from storage.objects where bucket_id = 'comprovativos' and name = _receipt_path) then
    raise exception 'Comprovativo não encontrado. Volte a anexar o ficheiro.' using errcode = '22023';
  end if;
  if exists (select 1 from public.deposits where receipt_path = _receipt_path)
     or exists (select 1 from public.loan_payments where receipt_path = _receipt_path) then
    raise exception 'Este comprovativo já foi usado.' using errcode = '23505';
  end if;
  if exists (select 1 from public.loan_payments where group_id = _l.group_id and channel = _channel
             and lower(btrim(transaction_ref)) = lower(btrim(_transaction_ref)) and status <> 'rejeitado')
     or exists (select 1 from public.deposits where group_id = _l.group_id and channel = _channel
             and lower(btrim(transaction_ref)) = lower(btrim(_transaction_ref)) and status <> 'rejeitado') then
    raise exception 'Já existe um registo com esta referência neste canal.' using errcode = '23505';
  end if;
  select * into _b from public._loan_balance(_loan_id, current_date);
  select coalesce(sum(amount), 0) into _pending from public.loan_payments where loan_id = _loan_id and status = 'pendente';
  if _amount > _b.principal_due + _b.interest_due - _pending then
    raise exception 'O valor é superior ao que falta pagar (incluindo pagamentos pendentes).' using errcode = '22023';
  end if;
  insert into public.loan_payments(loan_id, group_id, member_id, submitted_by, amount, payment_date, channel,
    payment_account_id, transaction_ref, receipt_path, notes)
  values (_l.id, _l.group_id, _l.member_id, _uid, _amount, _payment_date, _channel, _payment_account_id,
    btrim(_transaction_ref), _receipt_path, nullif(btrim(coalesce(_notes, '')), ''))
  returning id into _id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_l.group_id, _uid, 'pagamento_emprestimo_submetido', 'loan_payment', _id,
          jsonb_build_object('emprestimo', _l.id, 'valor', _amount, 'canal', _channel, 'estado_novo', 'pendente', 'comprovativo', _receipt_path));
  return _id;
end; $$;

create or replace function public.review_loan_payment(_payment_id uuid, _approve boolean, _reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _p public.loan_payments%rowtype; _l public.loans%rowtype; _others int; _b record;
  _new text; _status public.loan_status;
begin
  select * into _p from public.loan_payments where id = _payment_id for update;
  if _p.id is null or _uid is null or not public.is_finance_admin(_uid, _p.group_id) then
    raise exception 'Só o Diretor ou o Tesoureiro validam pagamentos.' using errcode = '42501';
  end if;
  if _p.status <> 'pendente' then raise exception 'Este pagamento já foi decidido.' using errcode = '22023'; end if;
  if public.is_own_member(_uid, _p.member_id) or _p.submitted_by = _uid then
    select count(distinct gm.id) into _others from public.group_members gm
    join public.group_member_roles r on r.member_id = gm.id
    where gm.group_id = _p.group_id and gm.status = 'ativo' and r.role in ('diretor','tesoureiro') and gm.user_id is distinct from _uid;
    if _others > 0 then
      raise exception 'Não pode decidir sobre um pagamento seu; outro Diretor ou Tesoureiro deve fazê-lo.' using errcode = '42501';
    end if;
  end if;
  if not _approve then perform public._req(_reason, 'O motivo da rejeição'); end if;
  _new := case when _approve then 'aprovado' else 'rejeitado' end;
  update public.loan_payments set status = _new, reviewed_by = _uid,
    reviewed_by_member = public._active_member_id(_uid, _p.group_id), reviewed_at = now(),
    rejection_reason = case when _approve then null else btrim(_reason) end where id = _p.id;
  select * into _l from public.loans where id = _p.loan_id for update;
  if _approve then
    select * into _b from public._loan_balance(_l.id, current_date);
    _status := case when _b.principal_due + _b.interest_due <= 0 then 'liquidado'::public.loan_status else 'em_pagamento'::public.loan_status end;
    if _status <> _l.status then update public.loans set status = _status where id = _l.id; end if;
  end if;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_p.group_id, _uid, case when _approve then 'pagamento_emprestimo_aprovado' else 'pagamento_emprestimo_rejeitado' end,
          'loan_payment', _p.id, jsonb_build_object('emprestimo', _p.loan_id, 'valor', _p.amount, 'estado_novo', _new,
          'motivo', case when _approve then null else btrim(_reason) end, 'estado_emprestimo', coalesce(_status::text, _l.status::text)));
  return _new;
end; $$;

revoke execute on function public._loan_balance(uuid, date) from public, anon, authenticated;
revoke execute on function public.loan_balance(uuid) from public, anon;
revoke execute on function public.submit_loan_payment(uuid, numeric, date, public.payment_channel, uuid, text, text, text) from public, anon;
revoke execute on function public.review_loan_payment(uuid, boolean, text) from public, anon;
grant execute on function public.loan_balance(uuid) to authenticated;
grant execute on function public.submit_loan_payment(uuid, numeric, date, public.payment_channel, uuid, text, text, text) to authenticated;
grant execute on function public.review_loan_payment(uuid, boolean, text) to authenticated;

create policy comprovativos_select_loan_payment on storage.objects for select to authenticated
using (bucket_id = 'comprovativos' and exists (select 1 from public.loan_payments lp
  where lp.receipt_path = objects.name and public.is_own_member((select auth.uid()), lp.member_id)));

create or replace function public.purge_test_group_finance(_group_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.member_private_data where group_id = _group_id and email not like '%@exemplo.test') then
    raise exception 'Só grupos de teste podem ser limpos.' using errcode = '42501';
  end if;
  perform set_config('smartpoupa.purge', 'on', true);
  delete from public.loan_payments where group_id = _group_id;
  delete from public.loan_installments where group_id = _group_id;
  delete from public.loan_disbursements where group_id = _group_id;
  delete from public.loan_votes where group_id = _group_id;
  delete from public.loans where group_id = _group_id;
  delete from public.savings_ledger where group_id = _group_id and reverses_entry_id is not null;
  delete from public.savings_ledger where group_id = _group_id;
  delete from public.deposits where group_id = _group_id;
  delete from public.group_payment_accounts where group_id = _group_id;
end; $$;