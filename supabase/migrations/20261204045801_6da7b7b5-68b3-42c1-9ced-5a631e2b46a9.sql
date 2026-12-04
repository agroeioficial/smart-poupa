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
    while _next < _pay.payment_date and _next <= _as_of and _p + _i > 0 loop
      _i := _i + round((_p + _i) * _l.interest_rate / 100, 2);
      _k := _k + 1;
      _next := _last + make_interval(months => _k + 1);
    end loop;
    _x := least(_pay.amount, _i); _i := _i - _x;
    _p := greatest(_p - (_pay.amount - _x), 0);
  end loop;
  while _next <= _as_of and _p + _i > 0 loop
    _i := _i + round((_p + _i) * _l.interest_rate / 100, 2); _k := _k + 1;
    _next := _last + make_interval(months => _k + 1);
  end loop;
  return query select _p, _i, _k, _last;
end; $$;
revoke execute on function public._loan_balance(uuid, date) from public, anon, authenticated;