-- Chạy sau khi UPGRADE_V1_1.sql trả thành công. Chỉ đọc metadata.
select column_name, data_type
from information_schema.columns
where table_schema='public' and table_name='ts_activities'
  and column_name in ('attachment_deleted_at','attachment_deleted_by')
order by column_name;

select schemaname, tablename, policyname, cmd, roles
from pg_policies
where schemaname='storage' and tablename='objects'
  and policyname='ts_audio_delete_v11';

select n.nspname as schema_name, p.proname as function_name,
  p.prosecdef as security_definer,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname='public' and p.proname in ('ts_today_calls','ts_finalize_audio_delete'))
   or (n.nspname='telesales_private' and p.proname='finalize_audio_delete_v11')
order by schema_name, function_name;
