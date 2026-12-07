ALTER TYPE "ResourceShareAccess" ADD VALUE 'comment';
ALTER TYPE "ResourceShareAccess" ADD VALUE 'contribute';

ALTER TABLE resource_shares ADD CONSTRAINT resource_shares_board_access_chk CHECK (
  (member_managed AND scope = 'board') OR
  (proposed_access IN ('read', 'write') AND effective_access IN ('read', 'write'))
);
