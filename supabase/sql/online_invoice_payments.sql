-- SunCash "Pay now" on invoices.
-- Only businesses switched on by the platform (online_pay) can use it: payments go into the platform's SunCash merchant account.
alter table public.businesses add column if not exists online_pay boolean not null default false;

create or replace function public.businesses_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('tally.bypass', true), '') = '1' or public.is_admin() then return new; end if;
  if new.plan_id is distinct from old.plan_id or new.paid_through is distinct from old.paid_through
     or new.trial is distinct from old.trial or new.suspended is distinct from old.suspended
     or new.complimentary is distinct from old.complimentary or new.online_pay is distinct from old.online_pay
     or new.owner_email is distinct from old.owner_email or new.device_seq is distinct from old.device_seq
     or new.created_at is distinct from old.created_at then
    raise exception 'Subscription details can only be changed by IslandTill POS.';
  end if;
  if not public.is_owner(old.id) then raise exception 'Only the owner can change business settings.'; end if;
  if not public.business_ok(old.id) then raise exception 'This business is paused until its subscription is paid.'; end if;
  return new;
end $$;

create table if not exists public.online_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id text not null,
  amount numeric(12,2) not null,
  suncash_ref text,
  status text not null default 'started',
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  receipt_id text
);
alter table public.online_payments enable row level security;   -- server functions only

-- Called by the invoice-pay function after SunCash confirms the payment: adds the payment to the invoice,
-- records the sale, takes stock off on the first payment, and marks the invoice paid when nothing is owed.
create or replace function public.record_online_invoice_payment(p_op uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare op record; d jsonb; b record; n int; rid text; at timestamptz := now(); total numeric; taxt numeric; before numeric; tax numeric; left_ numeric; rc jsonb; l jsonb;
begin
  select * into op from online_payments where id = p_op for update;
  if op is null then raise exception 'unknown payment'; end if;
  if op.status = 'paid' then return json_build_object('ok', true, 'already', true); end if;
  select data into d from records where business_id = op.business_id and kind = 'invoice' and id = op.invoice_id for update;
  if d is null then raise exception 'invoice missing'; end if;
  select tax_rate, tax_included into b from businesses where id = op.business_id;
  n := coalesce(jsonb_array_length(d->'payments'), 0) + 1;
  rid := 'inv:' || op.invoice_id || ':sc' || n;
  total := coalesce((d->>'total')::numeric, op.amount);
  taxt := coalesce((d->>'tax')::numeric, 0);
  select coalesce(sum((p->>'amount')::numeric), 0) into before from jsonb_array_elements(coalesce(d->'payments', '[]'::jsonb)) p;
  tax := case when total > 0 then round(op.amount * taxt / total, 2) else 0 end;
  left_ := greatest(0, round(total - before - op.amount, 2));
  rc := jsonb_build_object('id', rid, 'no', (d->>'no') || '-S' || n, 'at', at, 'empId', null,
    'lines', jsonb_build_array(jsonb_build_object('itemId', null, 'name', 'SunCash payment on invoice ' || (d->>'no'), 'qty', 1, 'price', op.amount, 'cost', 0, 'mods', '[]'::jsonb)),
    'discount', null, 'disc', 0, 'pts', 0, 'sub', case when b.tax_included then op.amount else op.amount - tax end, 'tax', tax, 'total', op.amount, 'taxRate', b.tax_rate,
    'method', 'online', 'payMethod', 'SunCash', 'tendered', op.amount, 'change', 0, 'refunded', false, 'refundAt', null, 'refundBy', null, 'ageCheckedBy', null,
    'ticketName', 'Invoice ' || (d->>'no'), 'customerId', d->'customerId', 'pointsEarned', 0, 'source', 'Invoice', 'sourceRef', op.suncash_ref);
  insert into records(business_id, kind, id, data, ts) values (op.business_id, 'receipt', rid, rc, at) on conflict do nothing;
  if not coalesce((d->>'stockDone')::boolean, false) then
    for l in select * from jsonb_array_elements(coalesce(d->'lines', '[]'::jsonb)) loop
      if l->>'itemId' is not null then
        update records set counter = counter - coalesce((l->>'qty')::numeric, 0)
          where business_id = op.business_id and kind = 'item' and id = l->>'itemId' and coalesce((data->>'track')::boolean, false);
      end if;
    end loop;
  end if;
  d := d || jsonb_build_object('payments', coalesce(d->'payments', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('id', rid, 'amount', op.amount, 'method', 'SunCash online', 'at', at)),
                               'stockDone', true, 'payDue', left_);
  if left_ < 0.005 then d := d || jsonb_build_object('status', 'paid', 'paidAt', at, 'paidMethod', 'SunCash online', 'receiptId', rid);
  elsif d->>'status' = 'draft' then d := d || jsonb_build_object('status', 'sent'); end if;
  update records set data = d where business_id = op.business_id and kind = 'invoice' and id = op.invoice_id;
  update online_payments set status = 'paid', paid_at = at, receipt_id = rid where id = op.id;
  return json_build_object('ok', true, 'left', left_);
end $$;
revoke execute on function public.record_online_invoice_payment(uuid) from public, anon, authenticated;
grant execute on function public.record_online_invoice_payment(uuid) to service_role;
