# Pi Remote

Use the Pi terminal you already have open from your phone. The extension streams the live TUI and routes keyboard input to that same Pi process.

## First use

1. From the agent-team checkout, run `./pi-extensions-setup.py --extensions pi-remote` to install the extension and its npm runtime dependencies. Keep starting Pi with `pi`. If it was open when the extension was installed, run `/reload` once.
2. Connect your Mac and phone to Tailscale. If your tailnet has no HTTPS certificate domains, enable **HTTPS Certificates** under **DNS** in the [Tailscale admin console](https://login.tailscale.com/admin/dns). Tailscale publishes the device's certificate name to a public transparency log when issuing the certificate. Access to the service stays inside the tailnet. [Tailscale HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates)
3. Run `/pi-remote` on your Mac. It opens a local browser tab with the one-time link and QR code. Open the link in your normal phone browser, then tap **Take control**. Bookmark the resulting page to return later.
4. Type directly in the terminal with a hardware keyboard or use the phone's text box. **Insert** puts text in the current Pi editor and **Send** also presses Enter. The key bar includes navigation, Escape, Tab, newline, queue, Enter, and Ctrl+C. Pressing a key on the Mac takes control back.

Pi Remote temporarily uses private Tailscale Serve on port 8443 while sharing. The Mac must stay awake and online with Pi open. Keep the bookmark after stopping, then pair again when you start a new share.

| Command | Action |
| --- | --- |
| `/pi-remote` | Start sharing if needed and generate a one-time invitation valid for 24 hours. |
| `/pi-remote pair 10m` | Replace the unused invitation with one valid for 10 minutes. |
| `/pi-remote status` | Check whether sharing is active and see the bookmark URL. |
| `/pi-remote devices` | List paired browser IDs and their connection state. |
| `/pi-remote revoke <id>` | Disconnect one browser and remove its access. |
| `/pi-remote stop` | Disable phone access and keep the local Pi session open. |
| **Ctrl+Alt+R** on the Mac | Stop sharing from the keyboard, including during a turn. |

## Compatibility

The mirror targets Pi 1.8.0 and uses its internal TUI render and input hooks. If those hooks change after a Pi update, startup reports an unsupported renderer and returns to your local terminal. The phone mirrors the Mac's terminal width, with smaller type and horizontal scrolling on narrow screens. Pi's alternate-screen scrollback remains managed by Pi. Inline terminal images appear as placeholders, and external editors and terminal apps pause remote input. Reloading Pi, switching conversations, or quitting Pi ends the share.

For reinstallation, keep `pi-remote.ts` in the Pi extensions directory alongside the `pi-remote/` folder. Run `npm ci --omit=dev --ignore-scripts` in `pi-remote/` to restore runtime dependencies. Run `node --test remote.test.ts` in that folder to check the mirror and pairing server locally.
