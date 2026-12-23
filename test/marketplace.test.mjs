import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {afterEach, beforeEach, test} from 'node:test';
import {buildSite} from '../scripts/buildSite.mjs';
import {checkPullRequest} from '../scripts/checkPullRequest.mjs';

const YELLOW = "export default {panels: {main: {render: () => 'yellow'}}};\n";
const BLUE = "export default {panels: {main: {render: () => 'blue'}}};\n";

let repo;
let base;

const git = (...args) => execFileSync('git', args, {cwd: repo, stdio: 'pipe'}).toString().trim();

function write(path, content) {
  mkdirSync(dirname(join(repo, path)), {recursive: true});
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
  writeFileSync(join(repo, path), text);
}

function writeVersion(version, code, {id = 'demo', ...overrides} = {}) {
  write(`extensions/${id}/${version}/index.js`, code);
  write(`extensions/${id}/${version}/manifest.json`, {
    id,
    name: 'Demo',
    version,
    engines: {metaConfiguratorApi: '^0.1.0', vue: '^3.5.0'},
    main: 'index.js',
    permissions: [],
    panels: [{id: 'main', label: 'Demo', icon: 'pi pi-box', modes: ['dataEditor']}],
    ...overrides,
  });
}

function commit() {
  git('add', '-A');
  git('commit', '-m', 'change');
  return git('rev-parse', 'HEAD');
}

async function errorsOfPullRequest(author = 'alice') {
  return (await checkPullRequest({base, head: commit(), author, cwd: repo})).errors;
}

function assertOnlyError(errors, pattern) {
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], pattern);
}

// a marketplace in which alice has published demo@1.0.0 (yellow)
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'marketplace-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.org');
  git('config', 'core.autocrlf', 'false');
  git('config', 'commit.gpgsign', 'false');
  write('publishers.json', {demo: ['alice']});
  write('withdrawn.json', {});
  writeVersion('1.0.0', YELLOW);
  base = commit();
});

afterEach(() => {
  rmSync(repo, {recursive: true, force: true});
});

test('changing the code of a published version is rejected', async () => {
  write('extensions/demo/1.0.0/index.js', BLUE);
  assertOnlyError(await errorsOfPullRequest(), /already published and can never be changed/);
});

test('deleting, renaming and adding files of a published version is rejected', async () => {
  git('rm', '-q', 'extensions/demo/1.0.0/index.js');
  assertOnlyError(await errorsOfPullRequest(), /already published/);

  git('reset', '-q', '--hard', base);
  git('mv', 'extensions/demo/1.0.0/index.js', 'extensions/demo/1.0.0/other.js');
  assert.equal((await errorsOfPullRequest()).length, 2);

  git('reset', '-q', '--hard', base);
  write('extensions/demo/1.0.0/extra.js', BLUE);
  assertOnlyError(await errorsOfPullRequest(), /already published/);
});

test('a version published after the pull request was created cannot be replaced', async () => {
  git('checkout', '-q', '-b', 'pull-request');
  writeVersion('1.0.1', BLUE);
  const head = commit();
  git('checkout', '-q', 'main');
  writeVersion('1.0.1', YELLOW);
  base = commit();
  const {errors} = await checkPullRequest({base, head, author: 'alice', cwd: repo});
  assert.ok(errors.some(error => /already published/.test(error)));
});

test('a new version is accepted, user names are not case-sensitive', async () => {
  writeVersion('1.0.1', BLUE);
  assert.deepEqual(await errorsOfPullRequest('Alice'), []);
});

test('the version must be higher than the newest one', async () => {
  writeVersion('0.9.0', BLUE);
  assertOnlyError(await errorsOfPullRequest(), /must be higher than 1\.0\.0/);
});

test('only listed publishers can publish, also if the pull request adds them', async () => {
  writeVersion('1.0.1', BLUE);
  write('publishers.json', {demo: ['alice', 'mallory']});
  assertOnlyError(await errorsOfPullRequest('mallory'), /"mallory" is not listed/);
});

test('a new extension must list its author and is reported for approval', async () => {
  writeVersion('1.0.0', YELLOW, {id: 'other'});
  assertOnlyError(await errorsOfPullRequest('bob'), /"bob" is not listed/);

  write('publishers.json', {demo: ['alice'], other: ['bob']});
  const result = await checkPullRequest({base, head: commit(), author: 'bob', cwd: repo});
  assert.deepEqual(result, {errors: [], newVersions: ['other/1.0.0'], newIds: ['other']});
});

test('folder names must match the manifest', async () => {
  writeVersion('1.0.1', BLUE, {version: '1.0.2'});
  assertOnlyError(await errorsOfPullRequest(), /manifest version is "1\.0\.2"/);
});

test('an invalid manifest and additional files are rejected', async () => {
  writeVersion('1.0.1', BLUE, {main: undefined});
  assertOnlyError(await errorsOfPullRequest(), /required property 'main'/);

  git('reset', '-q', '--hard', base);
  writeVersion('1.0.1', BLUE);
  write('extensions/demo/1.0.1/chunk.js', '');
  assertOnlyError(await errorsOfPullRequest(), /"chunk\.js" is not allowed/);
});

for (const code of [
  "import x from 'https://example.org/x.js'; export default {panels: {}};",
  "export * from './x.js'; export default {panels: {}};",
  "export default {panels: {}}; import('https://example.org/x.js');",
]) {
  test(`code with imports is rejected: ${code}`, async () => {
    writeVersion('1.0.1', code);
    assertOnlyError(await errorsOfPullRequest(), /must not import other modules/);
  });
}

test('code without default export and too large code are rejected', async () => {
  writeVersion('1.0.1', 'export const panels = {};');
  assertOnlyError(await errorsOfPullRequest(), /no default export/);

  git('reset', '-q', '--hard', base);
  writeVersion('1.0.1', `${BLUE}//${'x'.repeat(2 * 1024 * 1024)}`);
  assertOnlyError(await errorsOfPullRequest(), /larger than/);
});

test('the index lists all versions with hashes, newest first', async () => {
  writeVersion('1.10.0', BLUE);
  writeVersion('1.9.0', BLUE);
  write('withdrawn.json', {'demo@1.9.0': 'broken'});
  commit();
  const index = await buildSite(repo);

  assert.equal(index.schemaVersion, 1);
  const [{id, versions}] = index.extensions;
  assert.equal(id, 'demo');
  assert.deepEqual(
    versions.map(({version, withdrawn}) => [version, withdrawn]),
    [
      ['1.10.0', undefined],
      ['1.9.0', 'broken'],
      ['1.0.0', undefined],
    ]
  );
  assert.equal(versions[0].codeSha256, versions[1].codeSha256);
  assert.notEqual(versions[0].codeSha256, versions[2].codeSha256);
  assert.equal(readFileSync(join(repo, 'site/extensions/demo/1.0.0/index.js'), 'utf8'), YELLOW);
});

test('withdrawing a version that does not exist is an error', async () => {
  write('withdrawn.json', {'demo@7.0.0': 'typo'});
  await assert.rejects(buildSite(repo), /"demo@7\.0\.0" does not exist/);
});
