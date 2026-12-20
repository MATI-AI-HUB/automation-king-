DO $$
BEGIN
  IF to_regprocedure('public.current_bvai_tenant_id()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.current_bvai_tenant_id() SET search_path = ''''';
  END IF;
  IF to_regprocedure('studio.current_bvai_tenant_id()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION studio.current_bvai_tenant_id() SET search_path = ''''';
  END IF;
END $$;
