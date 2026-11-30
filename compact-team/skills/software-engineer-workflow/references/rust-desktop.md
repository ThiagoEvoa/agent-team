# Rust desktop apps

## Find the app and its development command

- Find the application crate, GUI dependency and version, supported OS targets, and documented dev command in manifests, the lockfile, app config, and CI. Start with the existing framework and dev command. For a Cargo-launched app in a workspace, select its package and binary if needed. For Tauri, inspect its app config and frontend scripts and use the project's Tauri dev command so frontend startup and Rust run together.
- For a new app with an open framework choice, compare a webview shell and a Rust GUI toolkit against required OS integrations, accessibility, and distribution. Verify only the prerequisites for the selected framework and targets, such as a linker, system libraries, webview, or graphical session.

## Keep the UI responsive

- Follow the framework's UI thread and event loop rules. Run blocking I/O or expensive work outside UI callbacks, and use the framework's event or dispatch mechanism to deliver results. Check how pending work is handled when its window closes if the change affects that lifecycle.
- For webview changes that call Rust, check request and response types across the bridge, validate inputs at the Rust boundary, and restrict any new permissions to the intended commands and windows using the project's framework version.

## Verify the affected behavior

- Run focused checks for the changed logic, then launch the app on an available supported host and exercise the changed flow. For bridge changes, exercise a real frontend-to-Rust round trip. Record which OS and flows were exercised, and report any UI checks blocked by the environment.
- Build and smoke-test the packaged app when packaging, bundled resources, or release-only behavior changes. Check the affected artifact on its target OS when available. Record compilation, launch, and package verification separately.

For Tauri v2, consult the official [prerequisites](https://v2.tauri.app/start/prerequisites/), [development guide](https://v2.tauri.app/develop/), [capabilities](https://v2.tauri.app/security/capabilities/), or [distribution guide](https://v2.tauri.app/distribute/) as applicable. For other frameworks or major versions, use the matching official documentation.
