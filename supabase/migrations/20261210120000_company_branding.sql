-- Company branding: each company in an organisation gets its own logo and
-- brand colour, set by the organisation's admins in Settings → Companies.
--
--   companies.logo_path         object path in the public company-logos bucket
--   set_company_brand(...)      saves the colours (brand_primary/secondary/accent)
--   set_company_logo(...)       saves or clears the logo path
--
-- The existing "Admins can update their own company" policy only covers the
-- admin's OWN company, so a group admin couldn't brand its other businesses.
-- These functions check instead that the company is in the caller's
-- organisation and that the caller is an active admin.
--
-- Logos are public (an <img> needs no token, and a logo isn't sensitive).
-- Uploads are limited to admins, into a folder named after a company in their
-- own organisation: company-logos/<company_id>/<file>. SVG is not accepted,
-- because an SVG opened directly can run script.

BEGIN;

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS logo_path TEXT;

-- ── The bucket ──────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('company-logos', 'company-logos', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE
   SET public = EXCLUDED.public,
       file_size_limit = EXCLUDED.file_size_limit,
       allowed_mime_types = EXCLUDED.allowed_mime_types;

-- True when the caller is an active admin and the folder is a company in their organisation.
CREATE OR REPLACE FUNCTION private.can_brand_company_folder(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.users u
      JOIN public.companies c ON c.organization_id = u.organization_id
     WHERE u.id = auth.uid()
       AND u.role = 'admin'
       AND u.deactivated_at IS NULL
       AND c.id::text = (storage.foldername(p_name))[1]
  );
$$;
REVOKE ALL ON FUNCTION private.can_brand_company_folder(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_brand_company_folder(TEXT) TO authenticated;

-- Public URLs need no policy; the Storage API's remove and replace look the row up first.
DROP POLICY IF EXISTS "Admins see company logos" ON storage.objects;
CREATE POLICY "Admins see company logos" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'company-logos' AND (SELECT private.can_brand_company_folder(name)));

DROP POLICY IF EXISTS "Admins upload company logos" ON storage.objects;
CREATE POLICY "Admins upload company logos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'company-logos' AND (SELECT private.can_brand_company_folder(name)));

DROP POLICY IF EXISTS "Admins replace company logos" ON storage.objects;
CREATE POLICY "Admins replace company logos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'company-logos' AND (SELECT private.can_brand_company_folder(name)))
  WITH CHECK (bucket_id = 'company-logos' AND (SELECT private.can_brand_company_folder(name)));

DROP POLICY IF EXISTS "Admins remove company logos" ON storage.objects;
CREATE POLICY "Admins remove company logos" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'company-logos' AND (SELECT private.can_brand_company_folder(name)));

-- ── Saving ──────────────────────────────────────────────────────────────────

-- The caller's organisation, if they are an active admin of the organisation p_company belongs to.
CREATE OR REPLACE FUNCTION private.brand_admin_org(p_company UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.organization_id
    FROM public.users u
    JOIN public.companies c ON c.organization_id = u.organization_id
   WHERE u.id = auth.uid() AND u.role = 'admin' AND u.deactivated_at IS NULL AND c.id = p_company;
$$;
REVOKE ALL ON FUNCTION private.brand_admin_org(UUID) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.set_company_brand(p_company UUID, p_primary TEXT, p_secondary TEXT, p_accent TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF private.brand_admin_org(p_company) IS NULL THEN
    RAISE EXCEPTION 'only an admin of this organisation can change a company''s branding';
  END IF;
  -- NULL resets to the app's default colours.
  IF (p_primary IS NOT NULL AND p_primary !~ '^#[0-9A-Fa-f]{6}$')
     OR (p_secondary IS NOT NULL AND p_secondary !~ '^#[0-9A-Fa-f]{6}$')
     OR (p_accent IS NOT NULL AND p_accent !~ '^#[0-9A-Fa-f]{6}$') THEN
    RAISE EXCEPTION 'colours must look like #1A2B3C';
  END IF;

  UPDATE public.companies
     SET brand_primary = upper(p_primary), brand_secondary = upper(p_secondary), brand_accent = upper(p_accent),
         updated_at = now()
   WHERE id = p_company;
END;
$$;
REVOKE ALL ON FUNCTION public.set_company_brand(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_company_brand(UUID, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_company_logo(p_company UUID, p_path TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF private.brand_admin_org(p_company) IS NULL THEN
    RAISE EXCEPTION 'only an admin of this organisation can change a company''s logo';
  END IF;
  -- The logo must live in this company's own folder. NULL removes it.
  IF p_path IS NOT NULL AND (storage.foldername(p_path))[1] IS DISTINCT FROM p_company::text THEN
    RAISE EXCEPTION 'that logo does not belong to this company';
  END IF;

  UPDATE public.companies SET logo_path = p_path, updated_at = now() WHERE id = p_company;
END;
$$;
REVOKE ALL ON FUNCTION public.set_company_logo(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_company_logo(UUID, TEXT) TO authenticated;

COMMIT;
