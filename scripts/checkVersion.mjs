import {readFileSync} from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import {init, parse} from 'es-module-lexer';
import semver from 'semver';

export const MAX_VERSION_SIZE = 2 * 1024 * 1024;

// Copy of EXTENSION_MANIFEST_SCHEMA of MetaConfigurator
const schema = JSON.parse(
  readFileSync(new URL('../schema/extension-manifest.schema.json', import.meta.url), 'utf8')
);
const validateSchema = new Ajv2020({allErrors: true}).compile(schema);

// Splits 'extensions/<id>/<version>/<file>'; undefined for any other path
export function parseExtensionPath(path) {
  const match = /^extensions\/([^/]+)\/([^/]+)\/(.+)$/.exec(path);
  return match ? {id: match[1], version: match[2], file: match[3]} : undefined;
}

// Checks the files of one version. files: Map from the path inside the version folder to a Buffer.
export async function checkVersion(id, version, files) {
  const name = `${id}@${version}`;
  if (!files.has('manifest.json')) {
    return {errors: [`${name}: manifest.json is missing`]};
  }
  let manifest;
  try {
    manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  } catch (error) {
    return {errors: [`${name}: manifest.json is not valid JSON: ${error.message}`]};
  }
  if (!validateSchema(manifest)) {
    return {
      errors: validateSchema.errors.map(
        error => `${name}: manifest.json ${error.instancePath || '/'} ${error.message}`
      ),
    };
  }

  const errors = [];
  const report = message => errors.push(`${name}: ${message}`);
  if (manifest.id !== id) {
    report(`the folder is named "${id}", but the manifest id is "${manifest.id}"`);
  }
  if (manifest.version !== version) {
    report(`the folder is named "${version}", but the manifest version is "${manifest.version}"`);
  }
  if (semver.valid(version) !== version) {
    report('the version must be a semantic version without build metadata, e.g. 1.0.0');
  }
  checkManifestValues(manifest, report);

  const size = [...files.values()].reduce((sum, content) => sum + content.length, 0);
  if (size > MAX_VERSION_SIZE) {
    report(`the files are larger than ${MAX_VERSION_SIZE} bytes`);
  }
  for (const file of files.keys()) {
    if (file !== 'manifest.json' && file !== manifest.main) {
      report(`"${file}" is not allowed, only manifest.json and "${manifest.main}"`);
    }
  }
  if (files.has(manifest.main)) {
    await checkCode(files.get(manifest.main).toString('utf8'), report);
  } else {
    report(`the code file "${manifest.main}" is missing`);
  }
  return {errors, manifest};
}

// What the schema cannot express, same rules as validateManifest.ts of MetaConfigurator
function checkManifestValues(manifest, report) {
  for (const [engine, range] of Object.entries(manifest.engines)) {
    if (semver.validRange(range) === null) {
      report(`engines.${engine} "${range}" is not a valid version range`);
    }
  }
  if (new Set(manifest.panels.map(panel => panel.id)).size < manifest.panels.length) {
    report('a panel id is used more than once');
  }
  for (const [setting, field] of Object.entries(manifest.settings ?? {})) {
    if (typeof field.default !== field.type) {
      report(`the default of the setting "${setting}" must be of type ${field.type}`);
    }
    if (field.enum && (field.type !== 'string' || !field.enum.includes(field.default))) {
      report(`the setting "${setting}" has an enum that does not fit its type or default`);
    }
  }
}

// The code must be one self-contained module: imported code could change without a new version
async function checkCode(code, report) {
  await init;
  let imports;
  let exports;
  try {
    [imports, exports] = parse(code);
  } catch (error) {
    report(`the code is not a valid JavaScript module: ${error.message}`);
    return;
  }
  // d === -2 is import.meta, which loads nothing
  if (imports.some(entry => entry.d !== -2)) {
    report('the code must not import other modules, bundle everything into one file');
  }
  if (!exports.some(entry => entry.n === 'default')) {
    report('the code has no default export');
  }
}
