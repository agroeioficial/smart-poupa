create or replace function public._loan_voters(_group uuid, _borrower uuid)
returns uuid[] language sql stable security definer set search_path to 'public' as $$
  with adm as (
    select coalesce(array_agg(distinct gm.id), '{}') a from public.group_members gm
    join public.group_member_roles gr on gr.member_id = gm.id
    where gm.group_id = _group and gm.status = 'ativo' and gm.id <> _borrower
      and gr.role in ('diretor','tesoureiro','secretario'))
  select case when cardinality(adm.a) > 0 then adm.a
    else (select coalesce(array_agg(gm.id), '{}') from public.group_members gm
          where gm.group_id = _group and gm.status = 'ativo' and gm.id <> _borrower) end
  from adm
$$;

create or replace function public._loan_vote_state(_loan_id uuid)
returns loan_status language plpgsql stable security definer set search_path to 'public' as $function$
declare _l public.loans%rowtype; _eligible uuid[]; _n int; _need int; _approvals int; _role public.group_role; _fallback boolean;
begin
  select * into _l from public.loans where id = _loan_id;
  if _l.status not in ('submetido','em_analise') then return _l.status; end if;
  if exists (select 1 from public.loan_votes where loan_id = _l.id and vote = 'rejeitado') then return 'rejeitado'; end if;
  _eligible := public._loan_voters(_l.group_id, _l.member_id);
  _n := cardinality(_eligible);
  _fallback := not exists (select 1 from public.group_member_roles gr where gr.member_id = any(_eligible)
                           and gr.role in ('diretor','tesoureiro','secretario'));
  if _n > 0 then
    select count(*) into _approvals from public.loan_votes
     where loan_id = _l.id and vote = 'aprovado' and voter_member_id = any(_eligible);
    _need := case when _fallback then 1 else least(_n, 3) end;
    if _approvals >= _need then
      if _n >= 3 and not _fallback then
        foreach _role in array array['diretor','tesoureiro','secretario']::public.group_role[] loop
          if exists (select 1 from public.group_member_roles gr where gr.member_id = any(_eligible) and gr.role = _role)
             and not exists (select 1 from public.loan_votes v
               join public.group_member_roles gr on gr.member_id = v.voter_member_id and gr.role = _role
               where v.loan_id = _l.id and v.vote = 'aprovado' and v.voter_member_id = any(_eligible)) then
            return 'em_analise';
          end if;
        end loop;
      end if;
      return 'aprovado';
    end if;
  end if;
  if exists (select 1 from public.loan_votes where loan_id = _l.id) then return 'em_analise'; end if;
  return 'submetido';
end; $function$;

create or replace function public.can_vote_loan(_uid uuid, _loan uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.loans l
    where l.id = _loan and public._active_member_id(_uid, l.group_id) = any(public._loan_voters(l.group_id, l.member_id)))
$$;
revoke execute on function public.can_vote_loan(uuid, uuid) from public, anon;
grant execute on function public.can_vote_loan(uuid, uuid) to authenticated, service_role;

drop policy loans_select on public.loans;
create policy loans_select on public.loans for select to authenticated using (
  public.is_group_admin((select auth.uid()), group_id) or public.is_own_member((select auth.uid()), member_id)
  or public.can_vote_loan((select auth.uid()), id));
drop policy loan_votes_select on public.loan_votes;
create policy loan_votes_select on public.loan_votes for select to authenticated using (
  public.is_group_admin((select auth.uid()), group_id) or public.can_vote_loan((select auth.uid()), loan_id));

do $$ declare _src text; begin
  _src := pg_get_functiondef('public.vote_loan(uuid,boolean,text)'::regprocedure);
  _src := replace(_src, 'not public.is_group_admin(_uid, _l.group_id)', 'not public.can_vote_loan(_uid, _l.id)');
  _src := replace(_src, 'Só a direção do grupo vota nos pedidos de empréstimo.', 'Não pode votar neste pedido de empréstimo.');
  execute _src;
  _src := pg_get_functiondef('public.submit_loan_request(uuid,numeric,integer,text,text,text,text)'::regprocedure);
  _src := replace(_src, 'O grupo precisa de pelo menos outro administrador ativo para decidir o pedido.', 'O grupo precisa de pelo menos outro membro ativo para decidir o pedido.');
  _src := replace(_src, '_s.interest_method, _s.interest_rate)
  returning id', '''simples_mensal'', 10)
  returning id');
  _src := replace(_src, '''metodo_juros'', _s.interest_method, ''taxa_juros'', _s.interest_rate', '''metodo_juros'', ''simples_mensal'', ''taxa_juros'', 10');
  if position('''simples_mensal'', 10)' in _src) = 0 then raise exception 'patch submit falhou'; end if;
  execute _src;
end $$;