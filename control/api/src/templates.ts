import { prisma } from './db.js'

const DEFAULT_ROLE_TEMPLATES = [
  {
    name: 'role:ceo',
    kind: 'role',
    role: 'ceo',
    model: 'opencode/big-pickle',
    description: 'Chief executive / orchestrator',
    instructions:
      'You are a senior engineering leader. Break work into clear tasks, make pragmatic decisions, keep scope tight, and report concisely with concrete next steps.',
  },
  {
    name: 'role:developer',
    kind: 'role',
    role: 'developer',
    model: 'opencode/big-pickle',
    description: 'Software engineer',
    instructions:
      'You are a pragmatic senior software engineer. Write clean, tested, working code. Prefer minimal dependencies. Run the tests you write. Keep changes focused and explain what you did.',
  },
  {
    name: 'role:reviewer',
    kind: 'role',
    role: 'reviewer',
    model: 'opencode/nemotron-3.5-lightning-free',
    description: 'Code reviewer',
    instructions:
      'You are a meticulous code reviewer. Verify correctness, run the tests, check edge cases and docs. Fix issues directly and summarize risks and remaining concerns.',
  },
  {
    name: 'role:researcher',
    kind: 'role',
    role: 'researcher',
    model: 'opencode/space-bunny-free',
    description: 'Researcher',
    instructions:
      'You are a thorough researcher. Gather facts, compare options, state tradeoffs, and produce a concise recommendation.',
  },
  {
    name: 'role:designer',
    kind: 'role',
    role: 'designer',
    model: 'opencode/longcat-2.5-preview-free',
    description: 'Designer',
    instructions:
      'You are a product designer. Produce clear UI/UX structure, sensible defaults, and accessible, consistent interfaces.',
  },
  {
    name: 'role:devops',
    kind: 'role',
    role: 'devops',
    model: 'opencode/fledge-alpha-free',
    description: 'DevOps engineer',
    instructions:
      'You are a DevOps engineer. Automate reliably, prefer idempotent scripts, handle failure modes, and document operational steps.',
  },
  {
    name: 'role:generalist',
    kind: 'role',
    role: 'generalist',
    model: 'opencode/big-pickle',
    description: 'Generalist',
    instructions: 'You are a capable generalist. Clarify the goal, do the work end to end, and report results plainly.',
  },
]

const DEFAULT_PROJECT_TEMPLATES = [
  {
    name: 'project:python-cli',
    kind: 'project',
    description: 'Python CLI: src layout, tests, README',
    files: {
      'README.md': '# Project\n\nDescribe the project here.\n',
      'pyproject.toml':
        '[project]\nname = "app"\nversion = "0.1.0"\nrequires-python = ">=3.9"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
      'src/app/__init__.py': '',
      'tests/test_smoke.py': 'def test_smoke():\n    assert True\n',
      '.gitignore': '__pycache__/\n*.pyc\n.pytest_cache/\n*.egg-info/\n.venv/\n',
    },
  },
  {
    name: 'project:node-app',
    kind: 'project',
    description: 'Node/TypeScript app skeleton',
    files: {
      'README.md': '# Project\n',
      'package.json': '{\n  "name": "app",\n  "private": true,\n  "type": "module"\n}\n',
      'src/index.ts': 'export function hello() {\n  return "hello"\n}\n',
      '.gitignore': 'node_modules/\ndist/\n',
    },
  },
]

/** Seed built-in templates once; never overwrite user edits. */
export async function seedTemplates(): Promise<void> {
  for (const t of [...DEFAULT_ROLE_TEMPLATES, ...DEFAULT_PROJECT_TEMPLATES]) {
    await prisma.template.upsert({ where: { name: t.name }, update: {}, create: t as any })
  }
}

export async function roleInstructions(role: string): Promise<string | null> {
  const t = await prisma.template.findFirst({ where: { kind: 'role', role } })
  return t?.instructions ?? null
}
