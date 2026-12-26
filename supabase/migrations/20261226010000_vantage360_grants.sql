-- VANTAGE 360: PostgREST needs schema/table grants in addition to RLS.
-- Also required in the Supabase dashboard: Project Settings > Data API >
-- Exposed schemas must include vantage360 (not settable from SQL alone
-- in every project configuration). Without exposure the API returns
-- PGRST106 "Invalid schema: vantage360" and sync cannot reach the tables.
grant usage on schema vantage360 to authenticated;
grant select, insert, update, delete on vantage360.schools to authenticated;
grant select, insert, update, delete on vantage360.assessments to authenticated;
grant select, insert, update, delete on vantage360.entries to authenticated;
grant select, insert on vantage360.audit_log to authenticated;
grant usage, select on all sequences in schema vantage360 to authenticated;
