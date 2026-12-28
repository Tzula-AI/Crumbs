# Signing the Firefox extension

Firefox keeps an extension after a restart only when Mozilla has signed it. Signing is free, and "unlisted" means the extension does not appear in Mozilla's store. Until there is a signed file, Crumbs shows the steps for a temporary install, which Firefox removes when it closes.

You need a free Mozilla account for this. Nobody else can do it for you: the extension belongs to the account that uploads it first, so use one that Tzula AI keeps.

## Make the file

```
npm ci
npm run build
```

This makes `out/firefox/crumbs.xpi`. Its version is the one in `package.json`. Mozilla accepts each version once, so raise the version before you sign again.

## Get it signed

1. Sign in at <https://addons.mozilla.org/developers/> and choose to submit a new add-on. For a later version, open Crumbs under "My Add-ons" and upload a new version there.
2. When it asks how to distribute the version, choose **On your own**.
3. Upload `out/firefox/crumbs.xpi`. The check may show warnings. Errors stop the upload.
4. Choose Firefox for desktop as the platform.
5. When it asks for source code, answer **Yes**, because the files are bundled. Make the package from the commit you built, and upload it:

   ```
   git archive --format=zip -o /tmp/crumbs-source.zip HEAD
   ```

   Tell the reviewers: "Node 25. Run `npm ci --ignore-scripts`, then `node scripts/build-connect.mjs`. The extension is in `out/extension-firefox`."
6. Wait for the email that says it is signed. Open the version under "My Add-ons" and save the `.xpi` with a right click, "Save Link As". A normal click installs it.

Mozilla may look at the extension again later.

## Put it in Crumbs

1. Save the signed file as `resources/firefox/crumbs-signed.xpi` and commit it.
2. Run `npm run build`. It stops when the file is not signed, and warns when the extension's code has changed since it was signed.
3. Turn the extension off and on in Settings. Firefox now shows the steps for a lasting install, with "Install Add-on From File".

Without that file the build works as before and offers the temporary install.

## When to sign again

Sign again when something in `extension/` or `src/shared/bridge.ts` changes. The build names the files that differ. People who installed an older signed file keep it until they install the new one, because Crumbs does not update it in Firefox.

## What Firefox asks people

- The install question says the extension passes on browsing activity and website content. Mozilla counts handing data to another program on the computer as passing it on, and Crumbs saves pages and their addresses.
- Access to all websites is asked later, from the Crumbs button in the toolbar.
- The extension needs Firefox 140 or newer, the first version with this question.

The extension's name inside Firefox is `crumbs@tzula.ai`. It is in `extension/firefox.json` and `src/shared/bridge.ts`. After the first signing it must never change.

## Sources

- [Submitting an add-on](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/)
- [Source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/)
- [Installing self-distributed extensions](https://extensionworkshop.com/documentation/publish/install-self-distributed/)
- [Built-in consent for data collection](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)
- [Temporary installation](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
