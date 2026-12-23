// Creates the website in site/: all published files and index.json, which MetaConfigurator reads
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {cp, mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join, relative, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import semver from 'semver';
import {checkVersion, parseExtensionPath} from './checkVersion.mjs';

export async function buildSite(root) {
  const versions = await readVersions(root);
  const withdrawn = JSON.parse(await readFile(join(root, 'withdrawn.json'), 'utf8'));
  const errors = [];
  const extensions = new Map();

  for (const {id, version, files} of versions.values()) {
    const result = await checkVersion(id, version, files);
    if (result.errors.length > 0) {
      errors.push(...result.errors);
      continue;
    }
    const manifestPath = `extensions/${id}/${version}/manifest.json`;
    const reason = withdrawn[`${id}@${version}`];
    const entry = {
      version,
      manifestPath,
      manifestSha256: sha256(files.get('manifest.json')),
      codeSha256: sha256(files.get(result.manifest.main)),
      publishedAt: getPublishedAt(root, manifestPath),
      engines: result.manifest.engines,
      ...(reason !== undefined && {withdrawn: String(reason)}),
    };
    extensions.set(id, [...(extensions.get(id) ?? []), {entry, manifest: result.manifest}]);
  }
  for (const key of Object.keys(withdrawn)) {
    if (!versions.has(key.replace('@', '/'))) {
      errors.push(`withdrawn.json: "${key}" does not exist`);
    }
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  const index = {
    schemaVersion: 1,
    extensions: [...extensions].map(([id, items]) => {
      items.sort((a, b) => semver.rcompare(a.entry.version, b.entry.version));
      const {name, description} = items[0].manifest;
      return {id, name, description, versions: items.map(item => item.entry)};
    }),
  };

  const site = join(root, 'site');
  await rm(site, {recursive: true, force: true});
  await mkdir(site);
  if (existsSync(join(root, 'extensions'))) {
    await cp(join(root, 'extensions'), join(site, 'extensions'), {recursive: true});
  }
  await writeFile(join(site, 'index.json'), JSON.stringify(index, null, 2));
  return index;
}

// All versions in extensions/, by '<id>/<version>', with the content of their files
async function readVersions(root) {
  const folder = join(root, 'extensions');
  const versions = new Map();
  if (!existsSync(folder)) {
    return versions;
  }
  for (const entry of await readdir(folder, {recursive: true, withFileTypes: true})) {
    if (entry.isDirectory()) {
      continue;
    }
    const fullPath = join(entry.parentPath, entry.name);
    const path = relative(root, fullPath).split(sep).join('/');
    const parsed = parseExtensionPath(path);
    if (!parsed) {
      throw new Error(`${path}: files must be in extensions/<id>/<version>/`);
    }
    const key = `${parsed.id}/${parsed.version}`;
    if (!versions.has(key)) {
      versions.set(key, {id: parsed.id, version: parsed.version, files: new Map()});
    }
    versions.get(key).files.set(parsed.file, await readFile(fullPath));
  }
  return new Map([...versions].sort(([a], [b]) => (a < b ? -1 : 1)));
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

// Time of the commit that added the file; the current time if it is not committed yet
function getPublishedAt(root, path) {
  try {
    const dates = execFileSync('git', ['log', '--diff-filter=A', '--format=%cI', '--', path], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return dates.toString().trim().split('\n').at(-1) || new Date().toISOString();
  } catch {
    return new Date().toISOString();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const index = await buildSite(fileURLToPath(new URL('..', import.meta.url)));
    const count = index.extensions.reduce((sum, extension) => sum + extension.versions.length, 0);
    console.log(`Created site/ with ${index.extensions.length} extension(s), ${count} version(s).`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
