# MetaConfigurator extension marketplace

This repository stores every published version of the MetaConfigurator extensions, including the code.
A published version never changes: `id@version` is always exactly the same code for everyone.
A change to the code always needs a new version.

## How it works

```
extensions/<id>/<version>/manifest.json   manifest of the version
extensions/<id>/<version>/<main>          code of the version, one bundled file
publishers.json                           GitHub accounts that may publish an extension
withdrawn.json                            versions that must not be installed any more
```

After a merge, a workflow publishes these files and the generated `index.json` with GitHub Pages.
MetaConfigurator reads `index.json` and shows the extensions in its _Extensions_ dialog. It only runs
code with the SHA-256 hash that the index listed when the extension was installed.

## Publish an extension

1. Bundle the extension into one JavaScript module without imports. Its default export must be
   `{panels: {<panelId>: <Vue component>}}`. See `extensions/background_demo` for an example.
2. Add the folder `extensions/<id>/<version>/` with only `manifest.json` and the file named in
   `main`. `id` and `version` must be the same as in the manifest. Maximum size: 2 MB.
3. New extension: add its id and your GitHub user name to `publishers.json`.
4. Open a pull request. The checks run automatically, and a maintainer reviews the code.

For an update, add a new folder with a higher version. Never edit an existing one: the checks reject it.

## Withdraw a version

If a version is broken or unsafe, add it to `withdrawn.json`; its files stay:

```json
{"my_extension@1.0.0": "Deletes data. Please update to 1.0.1."}
```

It can no longer be installed, and users who have it see the reason.

## Test locally

Requires Node.js 20.12 or newer.

```sh
npm install
npm test
npm run build
npm run serve    # http://localhost:4400
```

Start MetaConfigurator with `VITE_EXTENSION_MARKETPLACE_URL=http://localhost:4400/` to use the local
marketplace.

Check a branch like the pull request workflow does:

```sh
npm run check -- --base main --head my-branch --author <GitHub user>
```

## Repository setup (maintainers)

- _Settings > Pages_: use _GitHub Actions_ as the source.
- Protect `main`: require pull requests, a review by code owners, the checks `check` and `build`, and
  up-to-date branches. Block force pushes, and allow no bypassing.
- Set the maintainers in `.github/CODEOWNERS` and replace the placeholder in `publishers.json`.
- `schema/extension-manifest.schema.json` is a copy of `EXTENSION_MANIFEST_SCHEMA` in MetaConfigurator
  (`src/extensions/manifest/manifestSchema.ts`). Update it when the manifest format changes.
