// Audited compiler-only entrypoints at the exact Git dependency revisions.
const deep = {
  repository: 'git@github.com:UnlikeOtherAI/deep.agent.git',
  cache: 'deep.git',
  builder: 'scripts/build-package.mjs',
  builderBlob: 'abb13d1e4dd87a90d4f7e0ee935065851446b465',
  configuration: { 'tsconfig.base.json': '37044772ba874cf4b14269464fffac98491af508' },
}

export const privateGitPackageRecipes = [
  { ...deep, name: '@deep/identity', path: 'packages/identity',
    commit: 'de90582cf450fba20a3c3e2a5d572df7f0512ab8' },
  { ...deep, name: '@deep/memory', path: 'packages/memory',
    commit: '3c4b978331391f5bca25cff5ae7475d70e03124f' },
  { ...deep, name: '@deep/agent', path: 'packages/agent',
    commit: 'f0d8d1fc6f2cc8b92f81b3cabc17797b4034a7e2' },
  {
    name: '@remember-ninja/learning', path: 'packages/learning',
    commit: 'f5f4fa260799b1c6ac45246ca1b15ef5251ca1ce',
    repository: 'git@github.com:UnlikeOtherAI/remember.ninja.git', cache: 'remember.git',
    builder: 'packages/learning/build.mjs',
    builderBlob: '3dd3e7d1b0013a2f17f6435345906a178191f63d', configuration: {},
  },
]
