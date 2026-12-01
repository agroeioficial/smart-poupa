create table public.loan_disbursements (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null unique references public.loans(id) on delete restrict,
  group_id uuid not null references public.groups(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0 and amount <= 100000000),
  disbursement_date date not null,
  first_installment_date date not null,
  interest_total numeric(14,2) not null check (interest_total >= 0),
  total_due numeric(14,2) not null check (total_due >= amount),
  created_by uuid not null,
  created_by_member uuid not null references public.group_members(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint loan_disbursement_first_date check (first_installment_date > disbursement_date)
);
create index loan_disbursements_group_idx on public.loan_disbursements(group_id, created_at desc);
create index loan_disbursements_member_idx on public.loan_disbursements(member_id);
grant select on public.loan_disbursements to authenticated;
grant all on public.loan_disbursements to service_role;
alter table public.loan_disbursements enable row level security;
create policy "loan_disbursements_select" on public.loan_disbursements for select to authenticated using (
  public.is_finance_admin(auth.uid(), group_id) or public.is_own_member(auth.uid(), member_id)
);

create table public.loan_installments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete restrict,
  group_id uuid not null references public.groups(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  installment_number int not null check (installment_number >= 1),
  due_date date not null,
  principal_amount numeric(14,2) not null check (principal_amount > 0),
  interest_amount numeric(14,2) not null check (interest_amount >= 0),
  total_amount numeric(14,2) generated always as (principal_amount + interest_amount) stored,
  created_at timestamptz not null default now(),
  unique (loan_id, installment_number)
);
create index loan_installments_group_idx on public.loan_installments(group_id, due_date);
create index loan_installments_member_idx on public.loan_installments(member_id, due_date);
grant select on public.loan_installments to authenticated;
grant all on public.loan_installments to service_role;
alter table public.loan_installments enable row level security;
create policy "loan_installments_select" on public.loan_installments for select to authenticated using (
  public.is_finance_admin(auth.uid(), group_id) or public.is_own_member(auth.uid(), member_id)
);

create or replace function public._guard_loan_disbursement()
returns trigger language plpgsql set search_path = public as $$
begin
  if public._purge_allowed() then return coalesce(new, old); end if;
  raise exception 'Entregas de empréstimos não podem ser alteradas nem apagadas.' using errcode = '42501';
end; $$;
create trigger loan_disbursements_immutable before update or delete on public.loan_disbursements
for each row execute function public._guard_loan_disbursement();

create or replace function public._guard_loan_installment()
returns trigger language plpgsql set search_path = public as $$
begin
  if public._purge_allowed() then return coalesce(new, old); end if;
  raise exception 'As prestações do plano não podem ser alteradas nem apagadas.' using errcode = '42501';
end; $$;
create trigger loan_installments_immutable before update or delete on public.loan_installments
for each row execute function public._guard_loan_installment();

create or replace function public.disburse_loan(
  _loan_id uuid, _disbursement_date date, _first_installment_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid(); _l public.loans%rowtype; _me uuid;
  _id uuid; _i int; _principal numeric(14,2); _principal_base numeric(14,2);
  _interest numeric(14,2); _interest_base numeric(14,2); _interest_sum numeric(14,2) := 0;
  _fixed_interest numeric(14,2); _opening numeric(14,2) := 0;
begin
  select * into _l from public.loans where id = _loan_id for update;
  if _l.id is null or _uid is null or not public.has_group_role(_uid, _l.group_id, 'tesoureiro') then
    raise exception 'Só o Tesoureiro confirma a entrega do dinheiro.' using errcode = '42501';
  end if;
  if _l.status <> 'aprovado' then
    raise exception 'Só um empréstimo aprovado e ainda não entregue pode ser confirmado.' using errcode = '22023';
  end if;
  if _l.interest_method is null or _l.interest_rate is null then
    raise exception 'Este pedido não tem método e taxa de juros definidos; não é possível gerar o plano.' using errcode = '22023';
  end if;
  if _disbursement_date is null or _disbursement_date > current_date then
    raise exception 'A data da entrega não pode ser no futuro.' using errcode = '22023';
  end if;
  if _first_installment_date is null or _first_installment_date <= _disbursement_date then
    raise exception 'A primeira prestação deve vencer depois da data da entrega.' using errcode = '22023';
  end if;
  _me := public._active_member_id(_uid, _l.group_id);
  _principal_base := trunc(_l.amount / _l.term_months, 2);
  if _l.interest_method = 'fixa_unica' then
    _fixed_interest := round(_l.amount * _l.interest_rate / 100, 2);
  elsif _l.interest_method = 'simples_mensal' then
    _fixed_interest := round(_l.amount * _l.interest_rate / 100 * _l.term_months, 2);
  end if;
  if _l.interest_method in ('fixa_unica','simples_mensal') then
    _interest_base := trunc(_fixed_interest / _l.term_months, 2);
  end if;
  _opening := _l.amount;
  for _i in 1.._l.term_months loop
    _principal := case when _i < _l.term_months then _principal_base
                       else _l.amount - _principal_base * (_l.term_months - 1) end;
    _interest := case
      when _l.interest_method = 'sobre_saldo' then round(_opening * _l.interest_rate / 100, 2)
      when _i < _l.term_months then _interest_base
      else _fixed_interest - _interest_base * (_l.term_months - 1) end;
    insert into public.loan_installments(
      loan_id, group_id, member_id, installment_number, due_date, principal_amount, interest_amount)
    values (_l.id, _l.group_id, _l.member_id, _i,
            _first_installment_date + make_interval(months => _i - 1), _principal, _interest);
    _interest_sum := _interest_sum + _interest;
    _opening := _opening - _principal;
  end loop;
  insert into public.loan_disbursements(
    loan_id, group_id, member_id, amount, disbursement_date, first_installment_date,
    interest_total, total_due, created_by, created_by_member)
  values (_l.id, _l.group_id, _l.member_id, _l.amount, _disbursement_date,
          _first_installment_date, _interest_sum, _l.amount + _interest_sum, _uid, _me)
  returning id into _id;
  update public.loans set status = 'desembolsado' where id = _l.id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_l.group_id, _uid, 'emprestimo_desembolsado', 'loan', _l.id,
          jsonb_build_object('valor', _l.amount, 'juros', _interest_sum, 'total', _l.amount + _interest_sum,
                             'prestacoes', _l.term_months, 'primeira_prestacao', _first_installment_date,
                             'estado_anterior', 'aprovado', 'estado_novo', 'desembolsado'));
  return _id;
end; $$;

create or replace function public.submit_member_deposit(
  _group_id uuid, _member_id uuid, _collective_profile_id uuid, _amount numeric, _deposit_date date,
  _channel public.payment_channel, _payment_account_id uuid, _transaction_ref text,
  _receipt_path text, _notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid(); _me uuid; _target public.group_members%rowtype;
  _acc public.group_payment_accounts%rowtype; _id uuid;
begin
  if _uid is null or not public.has_group_role(_uid, _group_id, 'tesoureiro') then
    raise exception 'Só o Tesoureiro regista depósitos em nome de outro membro.' using errcode = '42501';
  end if;
  if (_member_id is null) = (_collective_profile_id is null) then
    raise exception 'Escolha um membro individual ou um perfil coletivo.' using errcode = '22023';
  end if;
  if _member_id is not null then
    select * into _target from public.group_members where id = _member_id and group_id = _group_id and status = 'ativo';
    if _target.id is null then
      raise exception 'O membro escolhido não está ativo neste grupo.' using errcode = '22023';
    end if;
  elsif not exists (select 1 from public.collective_profiles where id = _collective_profile_id and group_id = _group_id) then
    raise exception 'O perfil coletivo escolhido não pertence a este grupo.' using errcode = '22023';
  end if;
  if _amount is null or _amount <= 0 or _amount > 100000000 or _amount <> round(_amount, 2) then
    raise exception 'Indique um valor válido em MZN (até 2 casas decimais).' using errcode = '22023';
  end if;
  if _deposit_date is null or _deposit_date > current_date then
    raise exception 'A data do depósito não pode ser no futuro.' using errcode = '22023';
  end if;
  perform public._req(_transaction_ref, 'A referência da transação');
  perform public._req(_receipt_path, 'O comprovativo');
  if _payment_account_id is not null then
    select * into _acc from public.group_payment_accounts where id = _payment_account_id;
    if _acc.id is null or _acc.group_id <> _group_id or not _acc.active or _acc.channel <> _channel then
      raise exception 'A conta escolhida não é válida para este canal.' using errcode = '22023';
    end if;
  end if;
  if split_part(_receipt_path, '/', 1) <> _group_id::text or split_part(_receipt_path, '/', 2) <> _uid::text
     or not exists (select 1 from storage.objects where bucket_id = 'comprovativos' and name = _receipt_path) then
    raise exception 'Comprovativo não encontrado. Volte a anexar o ficheiro.' using errcode = '22023';
  end if;
  if exists (select 1 from public.deposits where receipt_path = _receipt_path) then
    raise exception 'Este comprovativo já foi usado noutro depósito.' using errcode = '23505';
  end if;
  if exists (select 1 from public.deposits where group_id = _group_id and channel = _channel
             and lower(btrim(transaction_ref)) = lower(btrim(_transaction_ref)) and status <> 'rejeitado') then
    raise exception 'Já existe um depósito com esta referência neste canal.' using errcode = '23505';
  end if;
  _me := public._active_member_id(_uid, _group_id);
  insert into public.deposits(group_id, member_id, collective_profile_id, submitted_by, submitted_by_member, amount,
                              deposit_date, channel, payment_account_id, transaction_ref, receipt_path, notes)
  values (_group_id, _member_id, _collective_profile_id, _uid, _me, _amount, _deposit_date,
          _channel, _payment_account_id, btrim(_transaction_ref), _receipt_path,
          nullif(btrim(coalesce(_notes, '')), ''))
  returning id into _id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_group_id, _uid, 'deposito_submetido', 'deposit', _id,
          jsonb_build_object('valor', _amount, 'canal', _channel, 'estado_novo', 'pendente',
                             'registado_pelo_tesoureiro', true, 'membro_id', _member_id,
                             'perfil_coletivo_id', _collective_profile_id, 'comprovativo', _receipt_path));
  return _id;
end; $$;

create or replace function public.purge_test_group_finance(_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.member_private_data where group_id = _group_id and email not like '%@exemplo.test') then
    raise exception 'Só grupos de teste podem ser limpos.' using errcode = '42501';
  end if;
  perform set_config('smartpoupa.purge', 'on', true);
  delete from public.loan_installments where group_id = _group_id;
  delete from public.loan_disbursements where group_id = _group_id;
  delete from public.loan_votes where group_id = _group_id;
  delete from public.loans where group_id = _group_id;
  delete from public.savings_ledger where group_id = _group_id and reverses_entry_id is not null;
  delete from public.savings_ledger where group_id = _group_id;
  delete from public.deposits where group_id = _group_id;
  delete from public.group_payment_accounts where group_id = _group_id;
end; $$;

revoke execute on function public._guard_loan_disbursement() from public, anon, authenticated;
revoke execute on function public._guard_loan_installment() from public, anon, authenticated;
revoke execute on function public.disburse_loan(uuid, date, date) from public, anon;
grant execute on function public.disburse_loan(uuid, date, date) to authenticated;
revoke execute on function public.submit_member_deposit(uuid, uuid, uuid, numeric, date, public.payment_channel, uuid, text, text, text) from public, anon;
grant execute on function public.submit_member_deposit(uuid, uuid, uuid, numeric, date, public.payment_channel, uuid, text, text, text) to authenticated;
revoke execute on function public.purge_test_group_finance(uuid) from public, anon, authenticated;
grant execute on function public.purge_test_group_finance(uuid) to service_role;