// Checks the changes of a pull request:
//   node scripts/checkPullRequest.mjs --base <commit> --head <commit> --author <GitHub user>
// The files are read from the git history and never executed or checked out. The workflow runs
// the script of the main branch, so a pull request cannot change its own checks.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import semver from 'semver';
import {checkVersion, parseExtensionPath} from './checkVersion.mjs';

export async function checkPullRequest({base, head, author, cwd = process.cwd()}) {
  const git = (...args) => execFileSync('git', args, {cwd, maxBuffer: 64 * 1024 * 1024});
  // -z: entries are separated by \0, so all file names are read correctly
  const list = (command, ...args) =>
    git(command, '-z', ...args).toString('utf8').split('\0').filter(Boolean);
  const readPublishers = commit =>
    JSON.parse(git('show', `${commit}:publishers.json`).toString('utf8'));

  const errors = [];
  const publishedFolders = new Set(
    list('ls-tree', '-r', '--name-only', base, '--', 'extensions/')
      .map(parseExtensionPath)
      .filter(Boolean)
      .map(({id, version}) => `${id}/${version}`)
  );

  // status, path, status, path, ... (--no-renames: a renamed file counts as deleted and added)
  const changes = list('diff', '--no-renames', '--name-status', `${base}...${head}`);
  const newVersions = new Map();
  for (let i = 0; i < changes.length; i += 2) {
    const [status, path] = [changes[i], changes[i + 1]];
    if (!path.startsWith('extensions/')) {
      continue;
    }
    const parsed = parseExtensionPath(path);
    if (!parsed) {
      errors.push(`${path}: files must be in extensions/<id>/<version>/`);
    } else if (status !== 'A' || publishedFolders.has(`${parsed.id}/${parsed.version}`)) {
      errors.push(
        `${path}: ${parsed.id}@${parsed.version} is already published and can never be changed. ` +
          'Publish a new version instead.'
      );
    } else {
      newVersions.set(`${parsed.id}/${parsed.version}`, parsed);
    }
  }

  const basePublishers = readPublishers(base);
  let headPublishers = {};
  try {
    headPublishers = readPublishers(head);
  } catch {
    errors.push('publishers.json is missing or not valid JSON');
  }

  const newIds = new Set();
  for (const [folder, {id, version}] of newVersions) {
    const prefix = `extensions/${folder}/`;
    const files = new Map();
    for (const entry of list('ls-tree', '-r', head, '--', prefix)) {
      const [info, path] = entry.split('\t');
      const [mode, type, object] = info.split(' ');
      if (type !== 'blob' || !mode.startsWith('100')) {
        errors.push(`${path}: only normal files are allowed, no links`);
        continue;
      }
      files.set(path.slice(prefix.length), git('cat-file', 'blob', object));
    }
    errors.push(...(await checkVersion(id, version, files)).errors);

    const newest = [...publishedFolders]
      .filter(published => published.startsWith(`${id}/`))
      .map(published => published.slice(id.length + 1))
      .sort(semver.rcompare)[0];
    if (newest && semver.valid(version) && !semver.gt(version, newest)) {
      errors.push(`${id}@${version}: the version must be higher than ${newest}`);
    }

    // for an existing extension, the accounts listed before this pull request count
    const isKnown = Object.hasOwn(basePublishers, id);
    const publishers = isKnown ? basePublishers[id] : headPublishers[id];
    const isPublisher =
      Array.isArray(publishers) &&
      publishers.some(name => String(name).toLowerCase() === author.toLowerCase());
    if (!isPublisher) {
      errors.push(`${id}: "${author}" is not listed as a publisher in publishers.json`);
    }
    if (!isKnown) {
      newIds.add(id);
    }
  }
  return {errors, newVersions: [...newVersions.keys()], newIds: [...newIds]};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {values} = parseArgs({
    options: {base: {type: 'string'}, head: {type: 'string'}, author: {type: 'string'}},
  });
  if (!values.base || !values.head || !values.author) {
    console.error('Usage: checkPullRequest.mjs --base <commit> --head <commit> --author <user>');
    process.exit(2);
  }
  const {errors, newVersions, newIds} = await checkPullRequest(values);
  if (errors.length > 0) {
    console.error(`The pull request cannot be merged:\n${errors.map(e => `- ${e}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`All checks passed. New versions: ${newVersions.join(', ') || 'none'}`);
  if (newIds.length > 0) {
    console.log(`New extension ids, to be approved by a maintainer: ${newIds.join(', ')}`);
  }
}
