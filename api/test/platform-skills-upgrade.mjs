import assert from 'node:assert/strict'
import { Client } from 'pg'

// Run only against the exclusive database prepared from the pre-catalogue migration set.
const url = process.env.DATABASE_URL
if (!url || !new URL(url).pathname.startsWith('/nessie_skills_upgrade_')) {
  throw new Error('An exclusive nessie_skills_upgrade_* database is required')
}
const client = new Client({ connectionString: url })
const categories = ['Engineering', 'Résumé / výzkum', 'Résumé / výzkum', '  Brand  ', '']
const ids = categories.map((_, index) => `10000000-0000-4000-8000-00000000000${index}`)
const pageId = '20000000-0000-4000-8000-000000000000'
const versionId = '30000000-0000-4000-8000-000000000000'
const releaseId = '40000000-0000-4000-8000-000000000000'
const body = 'Žádná ztráta textu. [Evidence](https://example.test/evidence).'
await client.connect()
try {
  if (process.argv[2] === 'prepare') {
    for (let index = 0; index < categories.length; index++) {
      await client.query(`INSERT INTO platform_skills (id,slug,name,description,category,updated_at)
        VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP)`,
      [ids[index], `upgrade-${index}`, `Upgrade ${index}`, 'Preserved draft', categories[index]])
    }
    await client.query(`INSERT INTO platform_skill_pages (id,skill_id,kind,title,path,status,updated_at)
      VALUES ($1,$2,'document','SKILL.md','SKILL.md','published',CURRENT_TIMESTAMP)`, [pageId, ids[0]])
    await client.query(`INSERT INTO platform_skill_versions (id,page_id,version_number,body,author_id,author_type)
      VALUES ($1,$2,1,$3,'nessie-platform','service')`, [versionId, pageId, body])
    await client.query(`INSERT INTO platform_skill_releases (id,skill_id,name,description,category,documents)
      VALUES ($1,$2,'Upgrade 0','Preserved draft',$3,$4)`, [releaseId, ids[0], categories[0],
      JSON.stringify({ 'SKILL.md': { pageId, versionId } })])
    await client.query('UPDATE platform_skills SET published_release_id=$1 WHERE id=$2', [releaseId, ids[0]])
    await client.query('UPDATE platform_skill_pages SET published_version_id=$1 WHERE id=$2', [versionId, pageId])
    console.log('Prepared legacy categories and an immutable published bundle')
  } else if (process.argv[2] === 'assert') {
    const rows = await client.query(`SELECT skill.id,skill.origin,skill.published_release_id,category.name,category.id AS category_id
      FROM platform_skills skill JOIN platform_skill_categories category ON category.id=skill.category_id
      WHERE skill.id=ANY($1::uuid[]) ORDER BY skill.id`, [ids])
    assert.deepEqual(rows.rows.map(row => row.name), categories)
    assert.equal(rows.rows[1].category_id, rows.rows[2].category_id)
    assert.equal(rows.rows[0].origin, 'nessie')
    assert.equal(rows.rows[1].origin, 'community')
    assert.equal(rows.rows[0].published_release_id, releaseId)
    const release = (await client.query('SELECT * FROM platform_skill_releases WHERE id=$1', [releaseId])).rows[0]
    assert.equal(release.review_id, null)
    assert.equal(release.endorsed, false)
    assert.deepEqual(release.documents, { 'SKILL.md': { pageId, versionId } })
    assert.equal((await client.query(`SELECT v->>'body' AS body FROM platform_skill_pages p, jsonb_array_elements(p.versions) v WHERE v->>'id'=$1`, [versionId])).rows[0].body, body)
    assert.equal((await client.query('SELECT to_regclass($1) AS remaining', ['catalog_category_backfill'])).rows[0].remaining, null)
    console.log('Upgrade preserved every category byte, shared category IDs, publication and version content; no review was invented')
  } else throw new Error('Choose prepare or assert')
} finally { await client.end() }
