-- Telesales CAMTECH V1.1 | chạy trên dự án Supabase Telesales hiện tại.
-- Migration bổ sung, không chạy lại schema.sql: giữ nguyên khách, nhân viên,
-- nhật ký chăm sóc và bucket riêng tư. Không xóa bản ghi âm nào khi cài đặt.
begin;

alter table public.ts_activities
  add column if not exists attachment_deleted_at timestamptz,
  add column if not exists attachment_deleted_by uuid references public.ts_profiles(id) on delete restrict;

create index if not exists ts_activities_attachment_path_v11
  on public.ts_activities(attachment_path) where attachment_path is not null;
create index if not exists ts_activities_calls_today_v11
  on public.ts_activities(created_at, customer_id) where event_type = 'call';

-- Chỉ có các khách đang được phép đọc theo RLS V1.
-- Khoảng thời gian nửa mở [00:00 hôm nay, 00:00 ngày mai) theo giờ Việt Nam.
create or replace function public.ts_today_calls()
returns table(customer_id uuid, last_call_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  with day_start as (
    select date_trunc('day', statement_timestamp() at time zone 'Asia/Ho_Chi_Minh') as vn
  )
  select a.customer_id, max(a.created_at) as last_call_at
  from public.ts_activities a cross join day_start d
  where a.event_type = 'call'
    and a.created_at >= (d.vn at time zone 'Asia/Ho_Chi_Minh')
    and a.created_at < ((d.vn + interval '1 day') at time zone 'Asia/Ho_Chi_Minh')
  group by a.customer_id
  order by a.customer_id;
$$;
revoke all on function public.ts_today_calls() from public, anon;
grant execute on function public.ts_today_calls() to authenticated;

-- DELETE chỉ dành cho đúng file có đường dẫn gắn với nhật ký.
-- Nhân viên hoạt động: bản ghi của chính mình, khách còn được phép truy cập.
-- Quản trị hoạt động: bản ghi của mọi khách. Không mở quyền với bucket khác.
drop policy if exists ts_audio_delete_v11 on storage.objects;
create policy ts_audio_delete_v11 on storage.objects
for delete to authenticated
using (
  bucket_id = 'telesales-audio'
  and (select auth.uid()) is not null
  and (select telesales_private.current_role()) in ('admin','staff')
  and exists (
    select 1
    from public.ts_activities a
    where a.attachment_path = storage.objects.name
      and telesales_private.can_access(a.customer_id)
      and (
        (select telesales_private.current_role()) = 'admin'
        or a.actor_id = (select auth.uid())
      )
  )
);

-- Trình duyệt KHÔNG được cấp UPDATE/DELETE trực tiếp ts_activities.
-- API Storage remove() xóa file thật; hàm dưới chỉ gỡ liên kết sau khi
-- xác minh quyền, đường dẫn và metadata của object đã biến mất.
-- Hàm đặc quyền đặt trong schema không công khai và bắt buộc xác thực/quyền.
create or replace function telesales_private.finalize_audio_delete_v11(
  p_activity_id uuid, p_attachment_path text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_activity public.ts_activities%rowtype;
begin
  v_role := telesales_private.current_role();
  if v_actor is null or v_role is null or v_role not in ('admin','staff') then
    raise exception 'Không có quyền xóa ghi âm' using errcode = '42501';
  end if;
  select * into v_activity from public.ts_activities
    where id = p_activity_id for update;
  if not found or not telesales_private.can_access(v_activity.customer_id)
    or (v_role <> 'admin' and v_activity.actor_id is distinct from v_actor) then
    raise exception 'Không có quyền xóa ghi âm' using errcode = '42501';
  end if;
  -- Idempotent retry for an already finalized deletion.
  if v_activity.attachment_path is null and v_activity.attachment_deleted_at is not null then
    return true;
  end if;
  if p_attachment_path is null or v_activity.attachment_path is null
      or v_activity.attachment_path is distinct from p_attachment_path then
    raise exception 'Đường dẫn ghi âm không còn khớp';
  end if;
  if exists (
    select 1 from storage.objects o
    where o.bucket_id = 'telesales-audio' and o.name = p_attachment_path
  ) then
    raise exception 'File ghi âm vẫn còn trong Storage; chưa hoàn tất xóa';
  end if;
  -- Không xóa hàng, không sửa note, result, event_type, actor hay created_at.
  update public.ts_activities
  set attachment_path = null,
      attachment_deleted_at = clock_timestamp(),
      attachment_deleted_by = v_actor
  where id = p_activity_id;
  return true;
end;
$$;
revoke all on function telesales_private.finalize_audio_delete_v11(uuid,text) from public, anon;
grant execute on function telesales_private.finalize_audio_delete_v11(uuid,text) to authenticated;

-- Public API is SECURITY INVOKER: the private implementation checks all rights.
create or replace function public.ts_finalize_audio_delete(
  p_activity_id uuid, p_attachment_path text
) returns boolean
language sql security invoker set search_path = ''
as $$
  select telesales_private.finalize_audio_delete_v11(p_activity_id,p_attachment_path);
$$;
revoke all on function public.ts_finalize_audio_delete(uuid,text) from public, anon;
grant execute on function public.ts_finalize_audio_delete(uuid,text) to authenticated;

-- Yêu cầu PostgREST cập nhật cache schema để nhận các hàm mới.
notify pgrst, 'reload schema';
commit;
