create table public.collective_profile_requests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  relation_type text not null check (relation_type in ('familia','amigos','colegas','outro')),
  proposed_by uuid not null references public.group_members(id) on delete restrict,
  status text not null default 'pendente_integrantes' check (status in ('pendente_integrantes','pendente_direcao','aprovado','rejeitado')),
  rejection_reason text,
  profile_id uuid references public.collective_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index collective_profile_requests_group_idx on public.collective_profile_requests(group_id, created_at desc);
grant select on public.collective_profile_requests to authenticated;
grant all on public.collective_profile_requests to service_role;
alter table public.collective_profile_requests enable row level security;
create policy "collective_profile_requests_admin" on public.collective_profile_requests for select to authenticated
using (public.is_group_admin(auth.uid(), group_id));
create trigger collective_profile_requests_updated_at before update on public.collective_profile_requests
for each row execute function public.set_updated_at();

create table public.collective_profile_request_members (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.collective_profile_requests(id) on delete restrict,
  group_id uuid not null references public.groups(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(request_id, member_id)
);
create index collective_profile_request_members_member_idx on public.collective_profile_request_members(member_id);
grant select on public.collective_profile_request_members to authenticated;
grant all on public.collective_profile_request_members to service_role;
alter table public.collective_profile_request_members enable row level security;
create policy "collective_profile_request_members_admin" on public.collective_profile_request_members for select to authenticated
using (public.is_group_admin(auth.uid(), group_id));

create table public.collective_profile_request_votes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.collective_profile_requests(id) on delete restrict,
  group_id uuid not null references public.groups(id) on delete restrict,
  voter_member_id uuid not null references public.group_members(id) on delete restrict,
  stage text not null check (stage in ('integrantes','direcao')),
  vote text not null check (vote in ('aprovado','rejeitado')),
  reason text,
  created_at timestamptz not null default now(),
  unique(request_id, stage, voter_member_id)
);
create index collective_profile_request_votes_group_idx on public.collective_profile_request_votes(group_id);
grant select on public.collective_profile_request_votes to authenticated;
grant all on public.collective_profile_request_votes to service_role;
alter table public.collective_profile_request_votes enable row level security;
create policy "collective_profile_request_votes_admin" on public.collective_profile_request_votes for select to authenticated
using (public.is_group_admin(auth.uid(), group_id));

create or replace function public._collective_request_participant(_uid uuid, _request_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.collective_profile_request_members rm
                 join public.group_members gm on gm.id = rm.member_id
                 where rm.request_id = _request_id and gm.user_id = _uid)
$$;
create policy "collective_profile_requests_participant" on public.collective_profile_requests for select to authenticated
using (public._collective_request_participant(auth.uid(), id));
create policy "collective_profile_request_members_participant" on public.collective_profile_request_members for select to authenticated
using (public._collective_request_participant(auth.uid(), request_id));
create policy "collective_profile_request_votes_participant" on public.collective_profile_request_votes for select to authenticated
using (public._collective_request_participant(auth.uid(), request_id));

create or replace function public.propose_collective_profile(_group_id uuid, _name text, _relation_type text, _member_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _me uuid; _id uuid; _count int;
begin
  _me := public._active_member_id(_uid, _group_id);
  if _me is null or not public.can_manage_members(_uid, _group_id) then
    raise exception 'Apenas Diretor ou Secretário podem propor perfis coletivos.' using errcode = '42501';
  end if;
  if _name is null or char_length(btrim(_name)) not between 2 and 120 then
    raise exception 'Indique um nome de perfil entre 2 e 120 caracteres.' using errcode = '22023';
  end if;
  if _relation_type not in ('familia','amigos','colegas','outro') then raise exception 'Tipo de relação inválido.' using errcode = '22023'; end if;
  _member_ids := coalesce(array(select distinct x from unnest(_member_ids) x), '{}');
  if cardinality(_member_ids) < 2 then raise exception 'Escolha pelo menos dois integrantes.' using errcode = '22023'; end if;
  select count(*) into _count from public.group_members gm
   where gm.id = any(_member_ids) and gm.group_id = _group_id and gm.collective_profile_id is null
     and public.is_active_member(gm.user_id, gm.group_id);
  if _count <> cardinality(_member_ids) then
    raise exception 'Todos os integrantes devem ser membros ativos deste grupo e ainda não ter perfil coletivo.' using errcode = '22023';
  end if;
  if exists (select 1 from public.collective_profile_request_members rm join public.collective_profile_requests r on r.id = rm.request_id
             where rm.member_id = any(_member_ids) and r.status in ('pendente_integrantes','pendente_direcao')) then
    raise exception 'Um dos integrantes já pertence a outra proposta pendente.' using errcode = '23505';
  end if;
  if exists (select 1 from public.collective_profiles where group_id = _group_id and lower(name) = lower(btrim(_name)))
     or exists (select 1 from public.collective_profile_requests where group_id = _group_id and lower(name) = lower(btrim(_name)) and status in ('pendente_integrantes','pendente_direcao')) then
    raise exception 'Já existe um perfil ou proposta com este nome.' using errcode = '23505';
  end if;
  insert into public.collective_profile_requests(group_id, name, relation_type, proposed_by)
  values (_group_id, btrim(_name), _relation_type, _me) returning id into _id;
  insert into public.collective_profile_request_members(request_id, group_id, member_id) select _id, _group_id, x from unnest(_member_ids) x;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_group_id, _uid, 'perfil_coletivo_proposto', 'collective_profile_request', _id,
          jsonb_build_object('nome', btrim(_name), 'integrantes', to_jsonb(_member_ids)));
  return _id;
end; $$;

create or replace function public._apply_collective_direction(_request_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _r public.collective_profile_requests%rowtype; _eligible uuid[]; _n int; _need int; _yes int;
        _role public.group_role; _profile uuid;
begin
  select * into _r from public.collective_profile_requests where id = _request_id;
  if _r.status <> 'pendente_direcao' then return _r.status; end if;
  select coalesce(array_agg(distinct gm.id), '{}') into _eligible from public.group_members gm
   join public.group_member_roles gr on gr.member_id = gm.id
   where gm.group_id = _r.group_id and gr.role in ('diretor','tesoureiro','secretario')
     and public.is_active_member(gm.user_id, gm.group_id);
  _n := cardinality(_eligible);
  if _n = 0 then return 'pendente_direcao'; end if;
  select count(distinct voter_member_id) into _yes from public.collective_profile_request_votes
   where request_id = _r.id and stage = 'direcao' and vote = 'aprovado' and voter_member_id = any(_eligible);
  _need := least(_n, 3);
  if _yes < _need then return 'pendente_direcao'; end if;
  if _n >= 3 then
    foreach _role in array array['diretor','tesoureiro','secretario']::public.group_role[] loop
      if exists (select 1 from public.group_member_roles where member_id = any(_eligible) and role = _role)
         and not exists (select 1 from public.collective_profile_request_votes v
                         join public.group_member_roles gr on gr.member_id = v.voter_member_id and gr.role = _role
                         where v.request_id = _r.id and v.stage = 'direcao' and v.vote = 'aprovado' and v.voter_member_id = any(_eligible)) then
        return 'pendente_direcao';
      end if;
    end loop;
  end if;
  insert into public.collective_profiles(group_id, name, relation_type, created_by)
  values (_r.group_id, _r.name, _r.relation_type, auth.uid()) returning id into _profile;
  update public.group_members set collective_profile_id = _profile
   where id in (select member_id from public.collective_profile_request_members where request_id = _r.id);
  update public.collective_profile_requests set status = 'aprovado', profile_id = _profile where id = _r.id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_r.group_id, auth.uid(), 'perfil_coletivo_criado', 'collective_profile', _profile,
          jsonb_build_object('proposta', _r.id, 'nome', _r.name));
  return 'aprovado';
end; $$;

create or replace function public.vote_collective_profile_request(_request_id uuid, _approve boolean, _reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _r public.collective_profile_requests%rowtype;
        _me uuid; _stage text; _total int; _yes int; _proposer_user uuid;
begin
  select * into _r from public.collective_profile_requests where id = _request_id for update;
  if _r.id is null or _r.status not in ('pendente_integrantes','pendente_direcao') then
    raise exception 'Proposta não encontrada ou já decidida.' using errcode = '22023';
  end if;
  select gm.id into _me from public.group_members gm
   where gm.user_id = _uid and gm.group_id = _r.group_id and public.is_active_member(_uid, _r.group_id);
  if _me is null then raise exception 'Apenas membros ativos podem votar.' using errcode = '42501'; end if;
  if _r.status = 'pendente_integrantes' then
    if not exists (select 1 from public.collective_profile_request_members where request_id = _r.id and member_id = _me) then
      raise exception 'A proposta ainda aguarda os votos dos integrantes escolhidos.' using errcode = '42501';
    end if;
    _stage := 'integrantes';
  else
    if not public.is_group_admin(_uid, _r.group_id) then
      raise exception 'A proposta agora aguarda a decisão da direção.' using errcode = '42501';
    end if;
    _stage := 'direcao';
  end if;
  if exists (select 1 from public.collective_profile_request_votes where request_id = _r.id and stage = _stage and voter_member_id = _me) then
    raise exception 'Já votou nesta etapa.' using errcode = '23505';
  end if;
  if not _approve and char_length(btrim(coalesce(_reason, ''))) < 3 then raise exception 'Indique o motivo da rejeição.' using errcode = '22023'; end if;
  insert into public.collective_profile_request_votes(request_id, group_id, voter_member_id, stage, vote, reason)
  values (_r.id, _r.group_id, _me, _stage, case when _approve then 'aprovado' else 'rejeitado' end,
          case when _approve then null else btrim(_reason) end);
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_r.group_id, _uid, 'perfil_coletivo_voto', 'collective_profile_request', _r.id,
          jsonb_build_object('etapa', _stage, 'voto', case when _approve then 'aprovado' else 'rejeitado' end));
  if not _approve then
    update public.collective_profile_requests set status = 'rejeitado', rejection_reason = btrim(_reason) where id = _r.id;
    return 'rejeitado';
  end if;
  if _stage = 'integrantes' then
    select count(*) into _total from public.collective_profile_request_members where request_id = _r.id;
    select count(*) into _yes from public.collective_profile_request_votes where request_id = _r.id and stage = 'integrantes' and vote = 'aprovado';
    if _yes = _total then
      update public.collective_profile_requests set status = 'pendente_direcao' where id = _r.id;
      -- Como nos restantes pedidos da direção, quem propôs conta como uma aprovação.
      select user_id into _proposer_user from public.group_members where id = _r.proposed_by;
      if public.is_group_admin(_proposer_user, _r.group_id) then
        insert into public.collective_profile_request_votes(request_id, group_id, voter_member_id, stage, vote)
        values (_r.id, _r.group_id, _r.proposed_by, 'direcao', 'aprovado') on conflict do nothing;
      end if;
      return public._apply_collective_direction(_r.id);
    end if;
    return 'pendente_integrantes';
  end if;
  return public._apply_collective_direction(_r.id);
end; $$;

create or replace function public.create_collective_profile(_group_id uuid, _name text, _relation_type text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Use uma proposta com integrantes: todos aprovam antes da decisão da direção.' using errcode = '42501';
end; $$;
create or replace function public.set_member_collective_profile(_member_id uuid, _profile_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  raise exception 'A composição do perfil coletivo só muda através de uma proposta aprovada.' using errcode = '42501';
end; $$;

revoke execute on function public._collective_request_participant(uuid, uuid) from public, anon;
revoke execute on function public._apply_collective_direction(uuid) from public, anon, authenticated;
revoke execute on function public.propose_collective_profile(uuid, text, text, uuid[]) from public, anon;
revoke execute on function public.vote_collective_profile_request(uuid, boolean, text) from public, anon;
grant execute on function public._collective_request_participant(uuid, uuid) to authenticated;
grant execute on function public.propose_collective_profile(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.vote_collective_profile_request(uuid, boolean, text) to authenticated;
