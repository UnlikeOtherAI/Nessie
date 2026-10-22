-- UOA owns SSO profiles and credentials. Product references and product-specific
-- grants/history remain; local and generic OIDC accounts keep their own data.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN display_name DROP NOT NULL;
UPDATE users SET email=NULL, display_name=NULL, avatar_url=NULL,
  avatar_attachment_id=NULL, password_hash=NULL WHERE uoa_sub IS NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_uoa_profile_authority CHECK (
  uoa_sub IS NULL OR (email IS NULL AND display_name IS NULL AND avatar_url IS NULL
    AND avatar_attachment_id IS NULL AND password_hash IS NULL)
);
