-- UOA profile/labels are no longer required local authority; typed broker migration clears bound mirrors.
ALTER TABLE public.users ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE public.users ALTER COLUMN "display_name" DROP NOT NULL;
ALTER TABLE public.organizations ALTER COLUMN "name" DROP NOT NULL;
ALTER TABLE public.teams ALTER COLUMN "name" DROP NOT NULL;
SELECT security.record_table_contracts('public',ARRAY['users','organizations','teams']);
