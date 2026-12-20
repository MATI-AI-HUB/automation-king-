-- Both functions only call pg_catalog built-ins, so an empty search_path changes nothing.
ALTER FUNCTION public.current_bvai_tenant_id() SET search_path = '';
ALTER FUNCTION studio.current_bvai_tenant_id() SET search_path = '';
