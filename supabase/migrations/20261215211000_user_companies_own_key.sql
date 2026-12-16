-- user_companies had (user_id, company_id) as its primary key, so the API
-- (PostgREST) read it as a second link between users and companies, and every
-- request embedding a person's company (users?select=company:companies(...))
-- became ambiguous and failed (HTTP 300, PGRST201): the People page among them.
--
-- An id of its own as the primary key, with the pair kept unique, removes the
-- second link. Nothing else changes.

BEGIN;

ALTER TABLE public.user_companies ADD COLUMN IF NOT EXISTS id UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.user_companies DROP CONSTRAINT IF EXISTS user_companies_pkey;
ALTER TABLE public.user_companies ADD CONSTRAINT user_companies_pkey PRIMARY KEY (id);
ALTER TABLE public.user_companies DROP CONSTRAINT IF EXISTS user_companies_user_company_key;
ALTER TABLE public.user_companies ADD CONSTRAINT user_companies_user_company_key UNIQUE (user_id, company_id);

COMMIT;
