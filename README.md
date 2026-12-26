# Mailwink

[Italiano](README.it.md)

A small Chrome extension that shows your unread Gmail count, notifies you of new mail with a sound of your choice, and lets you read, archive, trash and answer messages from a popup. It works with one or more Gmail accounts.

It uses the Gmail API through a Google Cloud project that **you** create. There is no server, no analytics and no third party between you and Google.

## 1. Load the extension

1. Download this repository and extract it to a folder that you plan to keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that directly contains `manifest.json`.

The options page opens. The extension's ID must be `dllbolhihmbllelomfcdmelnbpbhehek`. Requires Chrome 120 or later, or another Chromium browser of the same age.

## 2. Connect a Gmail account

Google lets an app read mail only through a registered project. Because the project is yours, no other developer gets access to your mail.

1. Signed in with the Gmail account you want to connect, open Google Cloud's [Personal mode](https://console.cloud.google.com/auth/overview/personal). Choose **Web application** and add this authorized redirect URI, including the final slash:

   ```
   https://dllbolhihmbllelomfcdmelnbpbhehek.chromiumapp.org/
   ```

2. Continue and copy the **client ID**, which ends in `.apps.googleusercontent.com`. The client secret is not needed: do not paste or share it.
3. Open the [Gmail API page](https://console.cloud.google.com/apis/library/gmail.googleapis.com), check that the new project is selected at the top, and press **Enable**.
4. In the extension's options press **+ Add account**, paste the client ID, press **Save and add account**, and grant the Gmail permission.

A Personal project accepts only the account that created it. For another account, repeat steps 1–3 with that account, then press **+ Add account** and choose it. Google refuses it because it does not belong to the first project, and the page shows where to paste the new ID. Accounts already connected keep using their own.

<details>
<summary>One project for several accounts</summary>

[Create a project](https://console.cloud.google.com/projectcreate) and enable the Gmail API. In [Google Auth Platform](https://console.cloud.google.com/auth/overview) choose the **External** audience, add your addresses under **Test users**, and create a **Web application** client with the same URI.

Google warns that the app is unverified and, in test mode, access expires every 7 days. Removing that limit means publishing the app, for which Google may require a public home page and privacy policy.

</details>

## Privacy

| | |
|---|---|
| **Reads** | The unread count; sender, subject and preview of listed or announced messages; the text of the messages you open |
| **Sends data to** | Google (`accounts.google.com`, `gmail.googleapis.com`, `oauth2.googleapis.com`). Opening a message with remote images also contacts the servers that host them, unless you block images |
| **Saves on disk** | Account addresses, client IDs and options |
| **Keeps in memory** | Access tokens (about an hour), counts, reply drafts, and sender, subject and preview of the 20 latest messages in each list, until the browser closes |
| **Never saves on disk** | Messages, passwords or history. No logs, no statistics |

Good to know:

- **The permission is broader than its use.** Moving a message to the trash requires `gmail.modify`, which also allows reading all mail and sending. It cannot delete permanently, bypassing the trash. The extension sends only when you press **Send**.
- **Email content is treated as untrusted.** It is rebuilt from an allowlist and shown in a sandboxed frame without scripts. Declared invisible images, usually trackers, are never loaded.
- **Remote images are shown by default.** They come from servers chosen by the sender, who may learn when you opened the message and your IP address. You can block them in the options and load them one message at a time with **Show images**.
- **Disguises are pointed out.** A link whose text names another site shows its real destination, invisible characters are removed from names, and you are told when a reply would go to an address other than the sender's. This helps, but it does not detect every scam.
- **New mail is announced by a system notification**, which the extension withdraws after 12 seconds. The operating system handles sender, subject and preview in the meantime. In the options you can choose the extension's own window instead, or nothing.
- **Authorization method.** The extension gets a token that lasts about an hour (OAuth implicit flow) and renews it through the Google session open in the browser. Google recommends another flow for websites, which here would mean storing a secret and a long-lived token on disk. The redirect that carries the token is intercepted by Chrome and does not reach any website.
- The code has automated tests but has not had an independent security review.

To withdraw access, press **Remove** in the options, or use [your Google Account](https://myaccount.google.com/connections).

## Development

No build step and no dependencies.

```
npm test                 # logic, against simulated Gmail responses
npm run test:browser     # the real extension in headless Edge, with a local fake Google
```

The second command needs Microsoft Edge and `openssl`. It uses a temporary profile and never touches a real account.

## License

[MIT](LICENSE). An independent project, not affiliated with Google. Gmail is a trademark of Google LLC.
