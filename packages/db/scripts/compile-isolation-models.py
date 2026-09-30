"""Compile the approved closed model catalogue into schema ownership and runtime metadata.

This is an offline compiler. It does not assign any legacy content to a team.
The checked-in migration is immutable after deployment; rerunning is a build-time
coverage check, not an installer or a runtime inference mechanism.
"""
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = ROOT / "api/prisma/schema.prisma"
PLAN = ROOT / "docs/plans/2026-09-30-team-isolation"
manifest = json.loads((PLAN / "relation-integrity-manifest.json").read_text())
source = SCHEMA.read_text()
entries = {m["model"]: m for m in manifest["models"]}
entries["LocalDirectoryAsset"] = {"model": "LocalDirectoryAsset", "table": "local_directory_assets", "class": "I"}

def parse(text):
    result = {}
    for match in re.finditer(r"^model (\w+)\s*\{([\s\S]*?)^\}", text, re.M):
        name, body = match.groups()
        table = re.search(r'@@map\("([^\"]+)"\)', body)
        fields = {}
        for line in body.splitlines():
            field = re.match(r'^\s*(\w+)\s+(Unsupported\("[^\"]+"\)|\w+)([?\[\]]*)\s*(.*)$', line)
            if field:
                key, kind, flags, attributes = field.groups()
                col = re.search(r'@map\("([^\"]+)"\)', attributes)
                fields[key] = {"type": kind, "column": col[1] if col else key, "flags": flags,
                               "attributes": attributes}
        result[name] = {"table": table[1] if table else name, "fields": fields, "body": body}
    return result

models = parse(source)
assert set(models) <= set(entries), (
    "Historical model compiler cannot rewrite current extensions; use their immutable correction compiler.",
    sorted(set(models) - set(entries)),
)
sql = ["-- Canonical real-team ownership. Existing rows remain sealed until an audited offline receipt."]

def add(name, field, declaration, sql_type, default=""):
    global source
    if field in models[name]["fields"]:
        return
    column = re.search(r'@map\("([^\"]+)"\)', declaration)
    column = column[1] if column else field
    source = re.sub(r"(^model " + name + r"\s*\{)", r"\1\n  " + field + " " + declaration, source, count=1, flags=re.M)
    sql.append(f'ALTER TABLE public."{models[name]["table"]}" ADD COLUMN "{column}" {sql_type}{default};')

for name, entry in entries.items():
    if name not in models:
        continue
    ownership = entry.get("plannedOwnership", {})
    for key in ["organizationId", "teamId"]:
        definition = ownership.get(key)
        if isinstance(definition, dict):
            field = definition.get("field", key)
            add(name, field, f'String? @map("{definition["column"]}") @db.Uuid', "uuid")
    if entry["class"] in ["T", "M", "Q"]:
        add(name, "isolationState", 'String @default("sealed") @map("isolation_state")', "text NOT NULL", " DEFAULT 'sealed'")
    if entry["class"] == "M" or name == "QueueJob":
        add(name, "dataKind", 'String? @map("data_kind")', "text")

add("Team", "organizationId", 'String? @map("organization_id") @db.Uuid', "uuid")
add("AuthSession", "selectedOrganizationId", 'String? @map("selected_organization_id") @db.Uuid', "uuid")
add("AuthSession", "selectedTeamId", 'String? @map("selected_team_id") @db.Uuid', "uuid")
add("AuthSession", "scopeGeneration", 'BigInt @default(0) @map("scope_generation")', "bigint NOT NULL", " DEFAULT 0")
add("AuditLog", "chainVersion", 'Int @default(1) @map("chain_version")', "integer NOT NULL", " DEFAULT 1")
add("AuditLog", "chainAnchorDigest", 'String? @map("chain_anchor_digest")', "text")
add("User", "localAvatarAssetId", 'String? @unique @map("local_avatar_asset_id") @db.Uuid', "uuid")
add("Organization", "localBrandAssetId", 'String? @unique @map("local_brand_asset_id") @db.Uuid', "uuid")
add("RealtimeEvent", "deliveryKind", 'String @default("durable") @map("delivery_kind")', "text NOT NULL", " DEFAULT 'durable'")
add("RealtimeEvent", "replayable", 'Boolean @default(true)', "boolean NOT NULL", " DEFAULT true")
add("RealtimeEvent", "expiresAt", 'DateTime? @map("expires_at") @db.Timestamptz(6)', "timestamptz")

# Preserve the inverse anchor as sealed migration metadata before removing the serving field.
if "projectId" in models["Team"]["fields"]:
    sql += ["INSERT INTO security.migration_receipts (object_kind, object_id, evidence) "
            "SELECT 'legacy_team_project_anchor', t.id::text, jsonb_build_object('projectId',t.project_id," 
            "'externalTeamId',t.external_team_id,'externalOrgId',t.external_org_id,'systemManaged',t.system_managed," 
            "'projectOrganizationId',p.organization_id,'canonicalProjectTeamId',p.team_id) "
            "FROM public.teams t LEFT JOIN public.projects p ON p.id=t.project_id;",
            'ALTER TABLE public.teams DROP COLUMN "project_id" CASCADE;']
    source = re.sub(r"(^model Team\s*\{[\s\S]*?)(^\})", lambda m: m[1] and re.sub(
        r'^\s*(projectId|project)\s+[^\n]*\n', '', m[1], flags=re.M) + m[2], source, count=1, flags=re.M)
    source = re.sub(r"(^model Project\s*\{[\s\S]*?)(^\})", lambda m: re.sub(
        r'^\s*teams\s+Team\[\][^\n]*\n', '', m[1], flags=re.M) + m[2], source, count=1, flags=re.M)

if "LocalDirectoryAsset" not in models:
    source += '''
/// Identity-control bytes for the unbound no-IdP install only. Never a team Attachment.
model LocalDirectoryAsset {
  id String @id @default(uuid()) @db.Uuid
  organizationId String @map("organization_id") @db.Uuid
  userId String? @map("user_id") @db.Uuid
  purpose String
  storageKey String @unique @map("storage_key")
  mimeType String @map("mime_type")
  byteSize BigInt @map("byte_size")
  contentDigest String @map("content_digest")
  width Int
  height Int
  revision Int @default(1)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  retiredAt DateTime? @map("retired_at") @db.Timestamptz(6)
  deleteAfter DateTime? @map("delete_after") @db.Timestamptz(6)
  organization Organization @relation("LocalAssetOrganization", fields: [organizationId], references: [id], onDelete: Restrict)
  user User? @relation("LocalAssetUser", fields: [userId], references: [id], onDelete: Restrict)
  currentAvatar User? @relation("CurrentLocalAvatar")
  currentBrand Organization? @relation("CurrentLocalBrand")
  @@index([organizationId, purpose])
  @@map("local_directory_assets")
}
'''
    source = re.sub(r"(^model User\s*\{)", r'\1\n  localAvatarAsset LocalDirectoryAsset? @relation("CurrentLocalAvatar", fields: [localAvatarAssetId], references: [id], onDelete: Restrict)\n  localDirectoryAssets LocalDirectoryAsset[] @relation("LocalAssetUser")', source, count=1, flags=re.M)
    source = re.sub(r"(^model Organization\s*\{)", r'\1\n  localBrandAsset LocalDirectoryAsset? @relation("CurrentLocalBrand", fields: [localBrandAssetId], references: [id], onDelete: Restrict)\n  localDirectoryAssets LocalDirectoryAsset[] @relation("LocalAssetOrganization")', source, count=1, flags=re.M)
    sql += ['''CREATE TABLE public.local_directory_assets (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES public.organizations(id),
      user_id uuid REFERENCES public.users(id), purpose text NOT NULL CHECK(purpose IN ('local_profile','local_org_brand')),
      storage_key text UNIQUE NOT NULL, mime_type text NOT NULL CHECK(mime_type IN ('image/png','image/jpeg','image/webp')),
      byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 10485760), content_digest text NOT NULL CHECK(content_digest ~ '^[0-9a-f]{64}$'),
      width integer NOT NULL CHECK(width BETWEEN 1 AND 8192), height integer NOT NULL CHECK(height BETWEEN 1 AND 8192),
      revision integer NOT NULL DEFAULT 1 CHECK(revision>0), created_at timestamptz NOT NULL DEFAULT now(),
      retired_at timestamptz, delete_after timestamptz,
      CHECK((purpose='local_profile' AND user_id IS NOT NULL) OR (purpose='local_org_brand' AND user_id IS NULL))
    );''',
    'CREATE UNIQUE INDEX users_local_avatar_asset_id_key ON public.users(local_avatar_asset_id);',
    'CREATE UNIQUE INDEX organizations_local_brand_asset_id_key ON public.organizations(local_brand_asset_id);',
    'ALTER TABLE public.users ADD CONSTRAINT users_local_avatar_asset_id_fkey FOREIGN KEY(local_avatar_asset_id) REFERENCES public.local_directory_assets(id);',
    'ALTER TABLE public.organizations ADD CONSTRAINT organizations_local_brand_asset_id_fkey FOREIGN KEY(local_brand_asset_id) REFERENCES public.local_directory_assets(id);']

SCHEMA.write_text(source)
models = parse(source)
assert set(models) == set(entries), "Unclassified model; update the frozen catalogue before generating."
catalogue = []
typescript = ["// Generated from the approved exhaustive model catalogue; compile-isolation-models.py.",
              "export type TenantModel = {", "  table: string; class: string", "  orgField?: string; teamField?: string",
              "  orgColumn?: string; teamColumn?: string; teamKinds?: readonly string[]", "}",
              "export const tenantModels: Readonly<Record<string, TenantModel>> = Object.freeze({"]
for name, entry in entries.items():
    model = models[name]
    value = {"table": model["table"], "class": entry["class"]}
    ownership = entry.get("plannedOwnership", {})
    for key, out in [("organizationId", "org"), ("teamId", "team")]:
        definition = ownership.get(key)
        if isinstance(definition, dict):
            field = definition.get("field", key)
            value[out + "Field"] = field
            value[out + "Column"] = model["fields"][field]["column"]
    if entry["class"] == "M":
        value["teamKinds"] = entry["teamKinds"]
    if name == "QueueJob":
        value["teamKinds"] = ["TEAM_CONTENT_JOB"]
    typescript.append("  " + name + ": " + json.dumps(value, separators=(",", ":")) + ",")
    catalogue.append({"model": name, **value})
typescript += ["})", ""]
(ROOT / "packages/db/src/tenant-models.ts").write_text("\n".join(typescript))
out = ROOT / "api/prisma/migrations/20260930100100_canonical_team_ownership"
out.mkdir(parents=True, exist_ok=True)
if not (out / "migration.sql").exists():
    (out / "migration.sql").write_text("\n".join(sql) + "\n")
(ROOT / "packages/db/scripts/isolation-catalogue.json").write_text("[\n" + ",\n".join(
    json.dumps(item, separators=(",", ":")) for item in catalogue) + "\n]\n")
print(f"Compiled exact {len(models)} model ownership catalogue; legacy rows remain sealed.")
