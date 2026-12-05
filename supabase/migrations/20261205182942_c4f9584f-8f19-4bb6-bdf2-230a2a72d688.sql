alter table public.groups add column savings_cycle_end_date date not null default ((date_trunc('year', now()) + interval '1 year' - interval '1 day')::date);

create table public.member_onboarding (
  member_id uuid primary key references public.group_members(id) on delete restrict,
  group_id uuid not null references public.groups(id) on delete restrict,
  notification_choice text check (notification_choice in ('permitidas','nao_permitidas','indisponivel')),
  notifications_answered_at timestamptz,
  accepted_terms_version_id uuid,
  terms_accepted_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index member_onboarding_group_idx on public.member_onboarding(group_id);
grant select on public.member_onboarding to authenticated;
grant all on public.member_onboarding to service_role;
alter table public.member_onboarding enable row level security;
create policy "member_onboarding_select_own" on public.member_onboarding for select to authenticated
using (public.is_own_member(auth.uid(), member_id));
create trigger member_onboarding_updated_at before update on public.member_onboarding
for each row execute function public.set_updated_at();

create table public.member_cycle_votes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  allow_above_savings boolean not null,
  allow_non_members boolean not null,
  cycle_started_at timestamptz not null,
  cycle_ends_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index member_cycle_votes_member_idx on public.member_cycle_votes(member_id, cycle_ends_at desc);
create index member_cycle_votes_group_idx on public.member_cycle_votes(group_id);
grant select on public.member_cycle_votes to authenticated;
grant all on public.member_cycle_votes to service_role;
alter table public.member_cycle_votes enable row level security;
create policy "member_cycle_votes_select_own" on public.member_cycle_votes for select to authenticated
using (public.is_own_member(auth.uid(), member_id));

create table public.group_terms_versions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete restrict,
  version_number integer not null,
  content text not null check (char_length(btrim(content)) between 20 and 50000),
  previous_version_id uuid references public.group_terms_versions(id) on delete restrict,
  status text not null default 'vigente' check (status in ('vigente','substituida','retirada')),
  review_state text not null default 'mantida' check (review_state in ('em_revisao','mantida','retirada')),
  created_by uuid references public.group_members(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(group_id, version_number)
);
create unique index group_terms_one_current_idx on public.group_terms_versions(group_id) where status = 'vigente';
create index group_terms_group_idx on public.group_terms_versions(group_id, version_number desc);
grant select on public.group_terms_versions to authenticated;
grant all on public.group_terms_versions to service_role;
alter table public.group_terms_versions enable row level security;
create policy "group_terms_versions_select" on public.group_terms_versions for select to authenticated
using (public.is_active_member(auth.uid(), group_id));
create trigger group_terms_versions_updated_at before update on public.group_terms_versions
for each row execute function public.set_updated_at();

alter table public.member_onboarding
  add constraint member_onboarding_terms_version_fk foreign key (accepted_terms_version_id)
  references public.group_terms_versions(id) on delete restrict;

create table public.group_terms_responses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete restrict,
  terms_version_id uuid not null references public.group_terms_versions(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  decision text not null check (decision in ('concordo','nao_concordo')),
  reason text,
  created_at timestamptz not null default now(),
  unique(terms_version_id, member_id),
  check ((decision = 'concordo' and reason is null) or (decision = 'nao_concordo' and char_length(btrim(coalesce(reason, ''))) >= 3))
);
create index group_terms_responses_group_idx on public.group_terms_responses(group_id, created_at desc);
create index group_terms_responses_member_idx on public.group_terms_responses(member_id);
grant select on public.group_terms_responses to authenticated;
grant all on public.group_terms_responses to service_role;
alter table public.group_terms_responses enable row level security;
create policy "group_terms_responses_select" on public.group_terms_responses for select to authenticated
using (public.is_own_member(auth.uid(), member_id) or public.is_group_admin(auth.uid(), group_id));

create table public.group_term_suggestions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete restrict,
  member_id uuid not null references public.group_members(id) on delete restrict,
  suggestion text not null check (char_length(btrim(suggestion)) between 10 and 2000),
  created_at timestamptz not null default now()
);
create index group_term_suggestions_group_idx on public.group_term_suggestions(group_id, created_at desc);
grant select on public.group_term_suggestions to authenticated;
grant all on public.group_term_suggestions to service_role;
alter table public.group_term_suggestions enable row level security;
create policy "group_term_suggestions_select" on public.group_term_suggestions for select to authenticated
using (public.is_own_member(auth.uid(), member_id) or public.is_group_admin(auth.uid(), group_id));

alter table public.group_events drop constraint if exists group_events_kind_check;
alter table public.group_events add constraint group_events_kind_check
  check (kind in ('membro_admitido','termos_revisados','termos_revisao_decidida'));

-- Os membros existentes e o primeiro Diretor não têm onboarding e mantêm o acesso.
create or replace function public.is_active_member(_uid uuid, _group uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.group_members gm
    where gm.user_id = _uid and gm.group_id = _group and gm.status = 'ativo'
      and not exists (select 1 from public.member_onboarding mo where mo.member_id = gm.id and mo.completed_at is null))
$$;
create or replace function public.has_group_role(_uid uuid, _group uuid, _role public.group_role)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_member(_uid, _group) and exists (
    select 1 from public.group_member_roles r join public.group_members gm on gm.id = r.member_id
    where gm.user_id = _uid and gm.group_id = _group and r.group_id = _group and r.role = _role)
$$;
create or replace function public.is_group_admin(_uid uuid, _group uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_member(_uid, _group) and exists (
    select 1 from public.group_member_roles r join public.group_members gm on gm.id = r.member_id
    where gm.user_id = _uid and gm.group_id = _group and r.group_id = _group
      and r.role in ('diretor','tesoureiro','secretario'))
$$;
create or replace function public._active_member_id(_uid uuid, _group uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select gm.id from public.group_members gm
  where gm.user_id = _uid and gm.group_id = _group and public.is_active_member(_uid, _group) limit 1
$$;
create or replace function public._in_collective(_uid uuid, _profile uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.group_members gm where gm.user_id = _uid and gm.collective_profile_id = _profile
                 and public.is_active_member(_uid, gm.group_id))
$$;

create or replace function public.set_group_savings_cycle_end(_group_id uuid, _end_date date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_group_role(auth.uid(), _group_id, 'diretor') then
    raise exception 'Apenas o Diretor pode definir o fim do ciclo.' using errcode = '42501';
  end if;
  if _end_date is null or _end_date < now()::date then
    raise exception 'Escolha uma data de hoje ou futura para terminar o ciclo.' using errcode = '22023';
  end if;
  update public.groups set savings_cycle_end_date = _end_date where id = _group_id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_group_id, auth.uid(), 'ciclo_poupanca_definido', 'group', _group_id, jsonb_build_object('fim', _end_date));
end; $$;

-- Nenhum texto-base é criado automaticamente: a direção publica o conteúdo.
create or replace function public.publish_group_terms(_group_id uuid, _content text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _me uuid; _previous uuid; _number int; _id uuid;
begin
  _me := public._active_member_id(_uid, _group_id);
  if _me is null or not public.is_group_admin(_uid, _group_id) then
    raise exception 'Apenas a direção ativa pode publicar os termos.' using errcode = '42501';
  end if;
  if _content is null or char_length(btrim(_content)) not between 20 and 50000 then
    raise exception 'Os termos devem ter entre 20 e 50.000 caracteres.' using errcode = '22023';
  end if;
  select id, version_number + 1 into _previous, _number from public.group_terms_versions
   where group_id = _group_id and status = 'vigente';
  if not found then
    select coalesce(max(version_number), 0) + 1 into _number from public.group_terms_versions where group_id = _group_id;
  end if;
  update public.group_terms_versions set status = 'substituida' where id = _previous;
  insert into public.group_terms_versions(group_id, version_number, content, previous_version_id, review_state, created_by)
  values (_group_id, _number, btrim(_content), _previous, case when _previous is null then 'mantida' else 'em_revisao' end, _me)
  returning id into _id;
  if _previous is not null then
    insert into public.group_events(group_id, kind, member_name)
    values (_group_id, 'termos_revisados', 'Os termos foram atualizados para a versão ' || _number || '. Leia e indique se concorda.');
  end if;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_group_id, _uid, 'termos_publicados', 'group_terms_version', _id, jsonb_build_object('versao', _number));
  return _id;
end; $$;

create or replace function public.respond_group_terms(_version_id uuid, _agree boolean, _reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _v public.group_terms_versions%rowtype; _me uuid;
begin
  select * into _v from public.group_terms_versions where id = _version_id and status = 'vigente';
  _me := public._active_member_id(_uid, _v.group_id);
  if _v.id is null or _me is null then raise exception 'Termos não encontrados ou sem acesso ao grupo.' using errcode = '42501'; end if;
  if not _agree and char_length(btrim(coalesce(_reason, ''))) < 3 then
    raise exception 'Explique por que não concorda com a revisão.' using errcode = '22023';
  end if;
  insert into public.group_terms_responses(group_id, terms_version_id, member_id, decision, reason)
  values (_v.group_id, _v.id, _me, case when _agree then 'concordo' else 'nao_concordo' end,
          case when _agree then null else btrim(_reason) end);
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_v.group_id, _uid, 'termos_resposta', 'group_terms_version', _v.id,
          jsonb_build_object('decisao', case when _agree then 'concordo' else 'nao_concordo' end));
end; $$;

create or replace function public.review_group_terms(_version_id uuid, _decision text)
returns void language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _v public.group_terms_versions%rowtype;
begin
  select * into _v from public.group_terms_versions where id = _version_id for update;
  if _v.id is null or not public.is_group_admin(_uid, _v.group_id) then
    raise exception 'Apenas a direção pode decidir a revisão.' using errcode = '42501';
  end if;
  if _v.status <> 'vigente' or _v.review_state <> 'em_revisao' then
    raise exception 'Esta revisão já foi decidida ou não está vigente.' using errcode = '22023';
  end if;
  if _decision = 'manter' then
    update public.group_terms_versions set review_state = 'mantida' where id = _v.id;
  elsif _decision = 'retirar' then
    if _v.previous_version_id is null then raise exception 'A versão inicial não pode ser retirada; publique uma revisão ajustada.' using errcode = '22023'; end if;
    update public.group_terms_versions set status = 'retirada', review_state = 'retirada' where id = _v.id;
    update public.group_terms_versions set status = 'vigente' where id = _v.previous_version_id;
  else
    raise exception 'Decisão inválida.' using errcode = '22023';
  end if;
  insert into public.group_events(group_id, kind, member_name)
  values (_v.group_id, 'termos_revisao_decidida', case when _decision = 'manter'
    then 'A direção manteve a versão ' || _v.version_number || ' dos termos.'
    else 'A direção retirou a versão ' || _v.version_number || ' e repôs a versão anterior.' end);
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_v.group_id, _uid, 'termos_revisao_decidida', 'group_terms_version', _v.id, jsonb_build_object('decisao', _decision));
end; $$;

create or replace function public.suggest_group_terms(_group_id uuid, _suggestion text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _me uuid; _id uuid;
begin
  _me := public._active_member_id(_uid, _group_id);
  if _me is null then raise exception 'Apenas membros ativos podem sugerir condições.' using errcode = '42501'; end if;
  if _suggestion is null or char_length(btrim(_suggestion)) not between 10 and 2000 then
    raise exception 'A sugestão deve ter entre 10 e 2.000 caracteres.' using errcode = '22023';
  end if;
  insert into public.group_term_suggestions(group_id, member_id, suggestion)
  values (_group_id, _me, btrim(_suggestion)) returning id into _id;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id)
  values (_group_id, _uid, 'termos_sugestao', 'group_term_suggestion', _id);
  return _id;
end; $$;

create or replace function public.submit_my_cycle_votes(_group_id uuid, _above_savings boolean, _non_members boolean)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _m public.group_members%rowtype;
        _cycle_end date; _cycle_start date; _end timestamptz;
begin
  select * into _m from public.group_members where user_id = _uid and group_id = _group_id and status in ('ativo','pendente_aprovacao');
  if _m.id is null then raise exception 'Não tem um cadastro válido neste grupo.' using errcode = '42501'; end if;
  if _above_savings is null or _non_members is null then raise exception 'Responda às duas votações.' using errcode = '22023'; end if;
  select savings_cycle_end_date into _cycle_end from public.groups where id = _group_id;
  if _cycle_end is null or _cycle_end < now()::date then
    raise exception 'A direção precisa de definir a data final do novo ciclo da poupança.' using errcode = '22023';
  end if;
  _cycle_start := make_date(extract(year from _cycle_end)::int, 1, 1);
  if exists (select 1 from public.member_cycle_votes where member_id = _m.id and cycle_started_at = _cycle_start::timestamptz) then
    raise exception 'Os votos só podem ser alterados no próximo ciclo da poupança.' using errcode = '22023';
  end if;
  _end := (_cycle_end + 1)::timestamptz;
  insert into public.member_cycle_votes(group_id, member_id, allow_above_savings, allow_non_members, cycle_started_at, cycle_ends_at)
  values (_m.group_id, _m.id, _above_savings, _non_members, _cycle_start::timestamptz, _end);
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_m.group_id, _uid, 'votos_ciclo_registados', 'group_member', _m.id,
          jsonb_build_object('acima_poupanca', _above_savings, 'nao_membros', _non_members, 'fim_ciclo', _cycle_end));
  return _end;
end; $$;

create or replace function public.set_my_notification_preference(_group_id uuid, _choice text)
returns void language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _m public.group_members%rowtype;
begin
  select gm.* into _m from public.group_members gm join public.member_onboarding mo on mo.member_id = gm.id
   where gm.user_id = _uid and gm.group_id = _group_id and gm.status in ('ativo','pendente_aprovacao');
  if _m.id is null then raise exception 'Primeiro acesso não encontrado.' using errcode = '42501'; end if;
  if _choice not in ('permitidas','nao_permitidas','indisponivel') then raise exception 'Escolha de notificações inválida.' using errcode = '22023'; end if;
  update public.member_onboarding set notification_choice = _choice, notifications_answered_at = now()
   where member_id = _m.id and completed_at is null;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_m.group_id, _uid, 'notificacoes_escolhidas', 'group_member', _m.id, jsonb_build_object('escolha', _choice));
end; $$;

create or replace function public.my_onboarding(_group_id uuid)
returns table (
  member_id uuid, group_id uuid, group_name text, member_status public.member_status,
  notification_choice text, notifications_answered_at timestamptz,
  allow_above_savings boolean, allow_non_members boolean, vote_cycle_ends_at timestamptz,
  terms_version_id uuid, terms_version integer, terms_content text,
  terms_accepted_at timestamptz, completed_at timestamptz, admission_approved boolean
) language plpgsql stable security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _m public.group_members%rowtype;
begin
  select * into _m from public.group_members gm
   where gm.user_id = _uid and gm.group_id = _group_id and gm.status in ('ativo','pendente_aprovacao');
  if _m.id is null or not exists (select 1 from public.member_onboarding mo where mo.member_id = _m.id) then return; end if;
  return query
  select _m.id, _m.group_id, g.name, _m.status, mo.notification_choice, mo.notifications_answered_at,
         cv.allow_above_savings, cv.allow_non_members, cv.cycle_ends_at,
         tv.id, tv.version_number, tv.content, mo.terms_accepted_at, mo.completed_at,
         exists (select 1 from public.member_status_requests ar where ar.member_id = _m.id and ar.kind = 'admissao' and ar.status = 'aprovado')
  from public.member_onboarding mo join public.groups g on g.id = mo.group_id
  left join lateral (select * from public.member_cycle_votes v where v.member_id = _m.id order by v.created_at desc limit 1) cv on true
  left join public.group_terms_versions tv on tv.group_id = _m.group_id and tv.status = 'vigente'
  where mo.member_id = _m.id;
end; $$;

create or replace function public.accept_initial_terms(_group_id uuid, _version_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _m public.group_members%rowtype; _v public.group_terms_versions%rowtype;
begin
  select gm.* into _m from public.group_members gm join public.member_onboarding mo on mo.member_id = gm.id
   where gm.user_id = _uid and gm.group_id = _group_id and gm.status in ('ativo','pendente_aprovacao')
     and mo.completed_at is null for update of gm;
  if _m.id is null then raise exception 'Primeiro acesso já concluído ou não encontrado.' using errcode = '22023'; end if;
  select * into _v from public.group_terms_versions where id = _version_id and group_id = _group_id and status = 'vigente';
  if _v.id is null then raise exception 'A direção ainda não publicou os termos do grupo.' using errcode = '22023'; end if;
  if not exists (select 1 from public.member_onboarding where member_id = _m.id and notifications_answered_at is not null)
     or not exists (select 1 from public.member_cycle_votes where member_id = _m.id and cycle_ends_at > now()) then
    raise exception 'Conclua primeiro as notificações e as duas votações.' using errcode = '22023';
  end if;
  insert into public.group_terms_responses(group_id, terms_version_id, member_id, decision)
  values (_group_id, _v.id, _m.id, 'concordo');
  update public.member_onboarding set accepted_terms_version_id = _v.id, terms_accepted_at = now(), completed_at = now()
   where member_id = _m.id;
  if exists (select 1 from public.member_status_requests where member_id = _m.id and kind = 'admissao' and status = 'aprovado') then
    update public.group_members set status = 'ativo', joined_at = coalesce(joined_at, now()) where id = _m.id;
    insert into public.group_events(group_id, kind, member_id, member_name) values (_m.group_id, 'membro_admitido', _m.id, _m.full_name);
  end if;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_m.group_id, _uid, 'primeiro_acesso_concluido', 'group_member', _m.id, jsonb_build_object('versao_termos', _v.id));
end; $$;

create or replace function public._apply_status_request(_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _r public.member_status_requests%rowtype; _m public.group_members%rowtype;
        _admin_roles public.group_role[]; _before public.group_role[];
begin
  select * into _r from public.member_status_requests where id = _request_id for update;
  select * into _m from public.group_members where id = _r.member_id for update;
  if _r.kind = 'admissao' then
    if _m.status not in ('convidado','pendente_aprovacao') then raise exception 'Este membro já não está a aguardar admissão.' using errcode = '22023'; end if;
    perform public._set_roles_logged(_m, _r.requested_roles, _r.requested_by, 'Admissão aprovada pela direção');
    update public.member_status_requests set status = 'aprovado', resolved_at = now() where id = _r.id;
    if _m.status = 'pendente_aprovacao' and not exists
      (select 1 from public.member_onboarding mo where mo.member_id = _m.id and mo.completed_at is null) then
      update public.group_members set status = 'ativo', joined_at = now() where id = _m.id;
      insert into public.group_events(group_id, kind, member_id, member_name) values (_m.group_id, 'membro_admitido', _m.id, _m.full_name);
    end if;
    insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
    values (_m.group_id, null, 'admissao_aprovada', 'group_member', _m.id, jsonb_build_object('pedido', _r.id));
    return;
  end if;
  if _r.kind = 'papeis' then
    perform public._validate_roles_change(_m, _r.requested_roles);
    _before := public._set_roles_logged(_m, _r.requested_roles, _r.requested_by, 'Aprovação da direção');
    update public.member_status_requests set status = 'aprovado', resolved_at = now() where id = _r.id;
    insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
    values (_m.group_id, null, 'papeis_alterados', 'group_member', _m.id,
            jsonb_build_object('anteriores', to_jsonb(_before), 'novos', to_jsonb(_r.requested_roles), 'pedido', _r.id));
    return;
  end if;
  perform public._validate_status_change(_m, _r.requested_status);
  update public.group_members set status = _r.requested_status where id = _m.id;
  update public.member_status_requests set status = 'aprovado', resolved_at = now() where id = _r.id;
  select coalesce(array_agg(role), '{}') into _admin_roles from public.group_member_roles
   where member_id = _m.id and role in ('diretor','tesoureiro','secretario');
  if cardinality(_admin_roles) > 0 then
    perform public._log_admin_roles(_m.id, _admin_roles,
      case _r.requested_status when 'suspenso' then 'suspenso' when 'excluido' then 'excluido' else 'reativado' end,
      null, 'Aprovação da direção');
  end if;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id, details)
  values (_m.group_id, null, 'estado_alterado', 'group_member', _m.id,
          jsonb_build_object('anterior', _m.status, 'novo', _r.requested_status, 'pedido', _r.id));
end; $$;

create or replace function public.accept_invitation(_member_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _m public.group_members%rowtype; _has_admission boolean;
begin
  select * into _m from public.group_members where id = _member_id and user_id = _uid and status = 'convidado' for update;
  if _m.id is null then raise exception 'Convite não encontrado.' using errcode = '22023'; end if;
  select exists (select 1 from public.member_status_requests where member_id = _m.id and kind = 'admissao') into _has_admission;
  if _has_admission then
    insert into public.member_onboarding(member_id, group_id) values (_m.id, _m.group_id) on conflict do nothing;
    update public.group_members set status = 'pendente_aprovacao' where id = _m.id;
  else
    update public.group_members set status = 'ativo', joined_at = now() where id = _m.id;
  end if;
  insert into public.audit_log(group_id, actor_id, action, entity, entity_id)
  values (_m.group_id, _uid, 'convite_aceite', 'group_member', _m.id);
end; $$;

create or replace function public.group_member_stats(_group_id uuid)
returns table (ativo integer, convidado integer, suspenso integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_group_admin(auth.uid(), _group_id) then raise exception 'Apenas a direção pode ver as estatísticas.' using errcode = '42501'; end if;
  return query select
    count(*) filter (where gm.status = 'ativo' and public.is_active_member(gm.user_id, gm.group_id))::int,
    count(*) filter (where gm.status = 'convidado')::int,
    count(*) filter (where gm.status = 'suspenso')::int
  from public.group_members gm where gm.group_id = _group_id;
end; $$;

revoke execute on function public.my_onboarding(uuid) from public, anon;
revoke execute on function public.set_my_notification_preference(uuid, text) from public, anon;
revoke execute on function public.submit_my_cycle_votes(uuid, boolean, boolean) from public, anon;
revoke execute on function public.accept_initial_terms(uuid, uuid) from public, anon;
revoke execute on function public.publish_group_terms(uuid, text) from public, anon;
revoke execute on function public.respond_group_terms(uuid, boolean, text) from public, anon;
revoke execute on function public.review_group_terms(uuid, text) from public, anon;
revoke execute on function public.suggest_group_terms(uuid, text) from public, anon;
revoke execute on function public.group_member_stats(uuid) from public, anon;
revoke execute on function public.set_group_savings_cycle_end(uuid, date) from public, anon;
grant execute on function public.my_onboarding(uuid) to authenticated;
grant execute on function public.set_my_notification_preference(uuid, text) to authenticated;
grant execute on function public.submit_my_cycle_votes(uuid, boolean, boolean) to authenticated;
grant execute on function public.accept_initial_terms(uuid, uuid) to authenticated;
grant execute on function public.publish_group_terms(uuid, text) to authenticated;
grant execute on function public.respond_group_terms(uuid, boolean, text) to authenticated;
grant execute on function public.review_group_terms(uuid, text) to authenticated;
grant execute on function public.suggest_group_terms(uuid, text) to authenticated;
grant execute on function public.group_member_stats(uuid) to authenticated;
grant execute on function public.set_group_savings_cycle_end(uuid, date) to authenticated;
