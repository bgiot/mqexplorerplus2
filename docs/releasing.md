# Packaging and releasing

## Make the packages

```bash
pnpm build
```

```bash
pnpm --filter @mqx/desktop package
```

This makes the installers of the computer you are on, in `apps/desktop/release/<platform>/dist`. In `apps/desktop`,
`node scripts/package.mjs win32 --dir` makes the unpacked app of another platform; `--only=deb` makes one kind of
installer. The Windows installer needs Windows (or a Mac with Rosetta), the `.rpm` needs `rpmbuild`.

What is in a package:

- the built app, and of `ibmmq` only what runs on that platform (`release/<platform>/app` and `modules`);
- on Windows and Linux, IBM's redistributable MQ client of `mq-client.json`, complete and unmodified (ARC-041);
- `mqx` with the Node.js of `node-runtime.json` (ARC-047);
- `LICENSE.txt` and `THIRD-PARTY-NOTICES.txt`. The notices are made from the installed npm packages; a package without a
  licence file stops the build (ARC-045).

Check a packaged or installed app (`MQX_E2E_HOST` and `MQX_E2E_ADMIN_PASSWORD` make it also connect):

```bash
node apps/desktop/scripts/smoke.mjs "<path of the executable>"
```

And its `mqx`, which is in `resources/bin` (on macOS `Contents/Resources/bin`):

```bash
node apps/desktop/scripts/smoke-cli.mjs "<path of mqx>"
```

CI does this for a pull request from a branch called `release/<version>`, with the Windows and Linux installers
as artifacts, kept for 3 days. It does nothing when only documents change (`*.md` files and `.claude`).

For any other branch, start it by hand when a change could affect the packages (Electron, `ibmmq`, the MQ
client, Node.js, `package.mjs`):

```bash
gh workflow run CI --ref <branch>
```

It makes the installers of a platform only when the checks on that platform and
the tests against IBM MQ have passed.

CI does nothing for macOS: it is a preview, and GitHub often has no Mac runner available. Check, package and try it on a Mac.

## Sign

Without certificates the packages are not signed, and Windows and macOS warn about them. To sign, add these secrets to the
GitHub repository (Settings > Secrets and variables > Actions). Nothing else has to change. Pull requests never get them.
For macOS, see below.

| Secret or variable | For |
|---|---|
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows, certificate in a file: the `.pfx` in base64, and its password |
| `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`, `AZURE_SIGN_PUBLISHER`, `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | Windows, with Azure's signing service instead of a file |

New code signing certificates for Windows are usually kept in hardware, so they cannot be exported to a `.pfx`: check that
before buying one, or use a signing service. IBM's programs in the package are left as IBM signed them.

### macOS

The Mac that makes the package has the "Developer ID Application" certificate in its keychain, and the access to Apple's
notary service, which this command asks for and saves in the keychain too (an app-specific password of the Apple ID):

```bash
xcrun notarytool store-credentials mqx-notary
```

Give both by name when you make the package. `CSC_NAME` is the name of the certificate without "Developer ID Application:":

```bash
CSC_NAME="<name> (<team ID>)" APPLE_KEYCHAIN_PROFILE=mqx-notary pnpm --filter @mqx/desktop package
```

Apple checks the app before the `.dmg` is made, which usually takes some minutes. Making the package fails when the signed app is
not notarised. Without `CSC_NAME` the package is not signed, which is enough to try it on the same Mac.

## Release

1. Update Electron, the MQ client (`mq-client.json`) and Node.js 24 (`node-runtime.json`) to their latest fixes, and go through Electron's
   [security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
2. In a pull request from a branch called `release/<version>`, set `version` in `apps/desktop/package.json` and write
   `docs/releases/<version>.md`, with the changes in three sections: *New features*, *Bug fixes* and *Security fixes*. A section
   without changes says so. Each change starts with the systems it is for: **All systems**, or for example **Linux**. List only
   what changed since the version before. The notes of a final version group the changes of all its pre-releases; those of
   1.0.0, the first one, have all features. If the packages are signed, take the paragraph about that out of the notes. A
   version with a hyphen, such as `1.0.0-rc.1`, becomes a pre-release on GitHub.
3. Try the installers of that pull request (artifacts of its CI run) on Windows and Linux, and your own on macOS: install over the previous
   version, connect with a saved password, and connect with TLS.
4. Merge it. The *Tag* workflow tags the merge as `v<version>` and starts the *Release* workflow. It never moves a tag that exists.
   When it fails, tag the merge by hand, which starts the release too:
   ```bash
   git tag v<version> <merge commit> && git push origin v<version>
   ```
   When only the start of the release failed, the tag is there already:
   ```bash
   gh workflow run Release --ref v<version>
   ```
5. The *Release* workflow runs all tests again. Only if they pass on Windows and Linux, it makes a **draft** release with
   their installers and `SHA256SUMS.txt`.
6. On a Mac, on that tag, make the macOS installer, signed and notarised (see *Sign*), and add it to the draft:
   ```bash
   pnpm run check && CSC_NAME="<name> (<team ID>)" APPLE_KEYCHAIN_PROFILE=mqx-notary pnpm --filter @mqx/desktop package
   ```
   ```bash
   gh release download v<version> --pattern SHA256SUMS.txt --dir apps/desktop/release/darwin/dist --clobber
   ```
   ```bash
   cd apps/desktop/release/darwin/dist && shasum -a 256 *-<version>-mac-*.dmg >> SHA256SUMS.txt
   ```
   ```bash
   gh release upload v<version> --clobber *-<version>-mac-*.dmg SHA256SUMS.txt
   ```
7. Look at the draft and publish it, with the macOS installer in it: the app links straight to the Windows and macOS installers.
   This also puts the website online for this version, and with it the list of versions that tells the app there is a new one
   (ARC-042). Everyone hears of a final version, and of a pre-release only who has one or asks for them in the settings.

## Website

`website` has the design and the home page; the other pages are those of `docs/user-guide`. The *Website* workflow builds it with
GitHub's own Jekyll, and adds `versions.json` with the published versions: run it again after deleting a release. For a pull
request the result is an artifact, `github-pages`. To put it online without a release:

```bash
gh workflow run Website --ref main
```

Once per repository: in *Settings > Pages* choose *GitHub Actions* as the source, and in *Settings > Environments >
github-pages* allow the tags `v*` to deploy.
