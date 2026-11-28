// Which staged files count as UI. Each "not UI" case is paired with a markup case of the same
// extension, so a detector that rejects everything cannot pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestPath, looksLikeUI } from '../src/staged.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'a11y-lens.mjs');

test('TypeScript generics and usage strings are not markup', () => {
  for (const code of [
    'export async function f(): Promise<void> {}',
    'const m = new Map<string, number>()',
    'type T = Record<string, Array<{ id: string }>>',
    'function g<T extends object>(x: T): T { return x }',
    "console.error('usage: fs-copy.mjs replace <src> <dest>')",
    'if (a < b && c > d) {}',
    '/// <reference types="vite/client" />\nexport {}',
    'const f = <T,>(x: T) => x',
    'type F = Array<(x: number) => string>',
  ]) {
    assert.equal(looksLikeUI(code), false, code);
  }
});

test('JSX and HTML in templates are markup', () => {
  for (const code of [
    'export const A = () => <button onClick={go}>Go</button>',
    'export const I = () => <Icon name="x" />',
    'return <><A /></>',
    'const tpl = html`<li class="row">${x}</li>`',
    'el.innerHTML = `<img src="a.png"/>`',
    'return <ui.Menu.Item key={k}>x</ui.Menu.Item>',
    'el.innerHTML = `<img src="${u}"><input type="text">`',
    'return "a<br>b"',
    'export default () => <Btn onClick={() => go()} />',
  ]) {
    assert.equal(looksLikeUI(code), true, code);
  }
});

test('test and mock paths are recognised, and source paths beside them are not', () => {
  for (const p of ['src/__tests__/A.tsx', 'a/__mocks__/b.js', 'src/A.test.tsx', 'src/A.spec.ts', 'x/y.test.mjs', 'src/Button.test.vue', 'src/a.spec.svelte']) {
    assert.equal(isTestPath(p), true, p);
  }
  for (const p of ['src/A.tsx', 'src/testing/Panel.tsx', 'src/latest.tsx', 'src/Contest.jsx', 'tests.html']) {
    assert.equal(isTestPath(p), false, p);
  }
});

test('a staged check sends only the UI source, not generics-only .ts or test files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'a11y-lens-staged-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'prompts.log');
  // An agent that records the prompt it was sent and finds nothing.
  writeFileSync(
    join(bin, 'claude'),
    "#!/usr/bin/env node\nlet i='';process.stdin.on('data',d=>i+=d).on('end',()=>{require('fs').writeFileSync(process.env.FAKE_LOG,i);process.stdout.write('[]')})\n",
  );
  chmodSync(join(bin, 'claude'), 0o755);
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  const stage = (path, body) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), body);
    git('add', path);
  };
  stage('src/api.ts', 'export async function load(): Promise<void> {}\n');
  stage('src/__tests__/A.test.tsx', 'it("x", () => render(<A />))\n');
  stage('src/A.tsx', 'export const A = () => <button>Go</button>\n');
  const r = spawnSync(process.execPath, [BIN, 'check', '--staged'], {
    cwd: repo,
    env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir, A11Y_LENS_AGENT: 'claude', FAKE_LOG: log },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const prompt = readFileSync(log, 'utf8');
  assert.match(prompt, /src\/A\.tsx/);
  assert.doesNotMatch(prompt, /src\/api\.ts/);
  assert.doesNotMatch(prompt, /A\.test\.tsx/);
});
