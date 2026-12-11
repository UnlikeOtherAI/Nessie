import assert from 'node:assert/strict'

const legacy = {
  product: 'bff1fa9e81414dd5dbcb53242abcad8604abacb7',
  inventory: '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101',
  pageFixture: '141b0fe762eddffc711690a8290b39fcefa252d8',
}
const candidate = {
  product: '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4',
  inventory: 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1',
  fixture: 'b52ed026177f92933bd0202178258e105c52e4c7',
}

export function explicitLaunchRevisions() {
  const selected = process.env.NESSIE_EXPLICIT_PRODUCT_REVISION ?? legacy.product
  const inventory = process.env.NESSIE_EXPLICIT_CANDIDATE_INVENTORY_SHA256
  if (inventory) {
    assert.match(selected, /^[0-9a-f]{40}$/)
    assert.match(inventory, /^[0-9a-f]{64}$/)
    return { product: selected, fixture: selected, inventory }
  }
  assert.ok(selected === legacy.product || selected === candidate.product, 'Unregistered explicit launch product')
  return selected === legacy.product ? legacy : candidate
}

export function verifyCandidateFixture(git, pins) {
  assert.equal(git('diff', '--name-only', pins.product, pins.fixture, '--',
    'api/src', 'api/prisma', 'worker/src', 'packages', 'pnpm-lock.yaml', 'executor', 'vendor'), '')
}
