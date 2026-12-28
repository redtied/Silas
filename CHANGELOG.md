# Changelog

## 1.0.2 (2026-12-28)

- Fix missing translation captions and malformed autocomplete word boundaries; check every literal translation use.
- Prevent stale settings/profile responses from replacing the visible UI, label controls for assistive technology, and await history writes on ordinary shutdown.
- Add isolated functional, settings UI and source-based previous-release migration checks.

- Ship only the original branded Tauri setup for Windows x64; keep the existing setup design. Back up existing portable data before moving to the installed version.
- Stage Windows updates, reject unrelated installation folders and remove only owned program files on uninstall.
- Use matching package and lock versions, and validate release tags and artifacts.
- Publish a Linux AppImage with the static runtime and update metadata, its .zsync sidecar and a Debian package.
- Use the operating system's light/dark theme for a fresh installation; preserve existing settings.
- Keep portable profile data beside the outer executable and refuse startup if portable storage is unavailable.
- Correct inaccurate VPN, profile, permission and privacy descriptions; restore damaged Russian text.
- Update dependency resolutions to address audit findings, refresh bilingual documentation and link the official site.
- Restrict privileged preload and IPC to the application’s exact internal page URLs.
- Harden backup encryption parameters and checksum handling, request IDs, selector escaping, and device layout identifiers.
- Use structured cloning for layout data to prevent untrusted keys from altering application objects.
- Update Worker tooling to patched Wrangler, Miniflare and ws versions.
- Correct absolute privacy claims in the branded setup without changing its layout.
- Keep profile identifiers reserved after deletion and recovery; separate profile storage and permission decisions.
- Avoid partial settings updates and persistence of temporary profile session URLs; keep private notes out of profile clones.
- Validate proxy endpoints and credentials, protect route transitions, avoid direct fallback and close dormant SOCKS connections.
- Apply the non-proxied UDP restriction to protected profile popups and avoid local DNSBL queries during protected diagnostics.
- Add isolated Electron profile and network regression checks.
- Reserve cleanup tickets before temporary profile creation and retry incomplete cleanup after a crash.
- Validate manual profile settings and shared defaults consistently; retain user-selected system options.
- Authenticate backup metadata, verify settings archives against the original installation, exclude service credentials from settings backups and use rollback for full restores.
- Harden local AI and translation endpoints, WireGuard helper readiness and temporary configuration handling.
- Separate camera and microphone grants; refuse unverified geolocation and sensitive extension requests.
- Enforce Chromium site isolation and a renderer sandbox without an application-imposed renderer ceiling.
- Require per-site wallet consent, isolate wallet events, refuse unverified relay routing, and encrypt WalletConnect session storage.
- Refuse Linux basic_text/unknown keyring fallback when saving encrypted browser secrets.

- Apply restrictive browser Permissions-Policy alongside the ad blocker, and limit high-entropy UA hints in Privacy mode.
- Limit high-entropy UA metadata in Service Workers without inventing device values; Shared Worker can be disabled through the separate Privacy control described below.
- Label the fingerprint preview and internal diagnostic readings separately; do not imply that either proves website anonymity.

- Minimize cross-origin HTTP referrer paths/queries and cap weak site referrer defaults in Privacy mode.
- Add a separate, visible restriction on high-entropy UA metadata in offline/service-worker-created Privacy page contexts; retain native basic values.

- Enforce exact endpoint-bound proxy credentials and transactional encrypted writes; reject stale library, payment and diagnostic route references.
- Isolate download metadata, profile-owned AI views and chat snapshots; retry incomplete profile deletion and avoid logging new raw URLs or keys.
- Default-deny sensitive extension Web permissions and cancel overlapping pending grants when revoked.
- Bound background device refresh and retire direct WalletConnect access on protected route changes.
- Limit temporary TLS overrides to the exact certificate, HTTPS endpoint and eligible error; disable overrides in Privacy mode.
- Require the selected tab and applied route for opt-in search suggestions; refuse redirects, cross-profile/stale responses and unprepared sessions.
- Enable native cookie encryption in the release build and development launcher; verify the fuse and secure storage before opening new encrypted profile data, prompt for an existing store and refuse an unencrypted runtime on a marked store. Old untouched records may remain plaintext until rewritten; avoid downgrading.
- Add an optional Strict site isolation switch to Privacy profiles (off by default): block cross-origin embedded frames and HTTP/WS subresources, preserve normal top-level navigation, restore compatibility on disable, and show a visible strict status.

- Use native Chromium website color-scheme changes and show the effective light/dark state in the header. Remove website-specific theme cookies, internal controllers, URL edits and navigation suppression; sites retain their own appearance preferences.

- Show a native Silas error page for an otherwise empty HTTP 4xx/5xx document. Keep site-supplied error content and active pages untouched. The full address can be opened in the system browser only after explicit confirmation; Silas profile isolation and network settings are not transferred.

- Offer an explicit native Blink SharedWorker denial in Privacy, also selected by Strict site isolation, without forging worker data. Changes in opened profiles require restarting Silas; show a pending-restart badge. Keep dedicated and service workers available. Limit cross-origin document.referrer reads in Privacy in addition to the existing HTTP policy.

- Update Electron to 45.8.2; update the Windows installer ZIP and JSON dependencies, bound archive extraction and reject unsupported Windows paths and special entries.
- Validate legacy import keys, limit and verify selected file reads, and make backup identity and staged settings writes safer. Use a randomized temporary directory for the helper downloader.
- Include all referenced development checks in the public-file manifest. Build the pinned Wireproxy source with Go 1.27.5 and patched locked dependencies, verify all platform checksums and preserve the upstream license. Packaging rejects the old or an unverified helper.

- Release window-owned IPC listeners and hidden overlay renderers when a window closes. Do not retain closed address suggestion instances or tab metadata.
- Prevent stale or concurrent sleep operations from discarding a selected, loading or navigated page; bound favicon responses and keep recent cache entries instead of clearing the entire set.

- Release the completed sign-in overlay renderer instead of retaining a hidden window; verify native window cleanup with a bounded component test.

- Preserve the last selected tab when switching between profiles. Restore sleeping pages and their scroll position without retaining their inactive renderers.
- Show a correct disabled state for manual update checks and disable the button when checks are turned off. Refresh the settings section after toggling the preference.
- Skip Windows browser registration for an explicitly isolated user-data directory, so a separate test or development copy does not replace the installed browser's registration.
- Restrict Pro issuance requests to a valid HTTPS endpoint without embedded credentials, query, fragment or redirects. Reject unsafe addresses before loading the signing key.
- Embed the branded Windows installer payload as a verified PE resource instead of a large compiled-in constant. Verify package contents, PE section lengths, native cookie encryption and the portable restart path.
- Verify Linux package dependencies and AppImage update metadata. Check Mac helper and app signatures after Electron fuses have been applied; run separate native Intel and Apple silicon smoke tests.
- Test migration of synthetic data created by the actual previous published Windows browser, including profiles, selected tabs, settings, history, bookmarks, password autofill and cookies. Native cookie rewrite uses the system key store; the release CI also checked the installed Windows browser. Real-world migration and update scenarios still require further testing.
- Record reproducible Windows workload results and the limits of the test; no performance or anonymity guarantees for arbitrary websites.

- Keep password autofill matched to the exact saved web origin. Older entries remain available for manual retrieval and can be re-saved for autofill.
- Check the current profile route and ask before an IP diagnostic uses a direct connection. Use a bounded HTTPS check and an optional licensed local country database; the diagnostic does not establish anonymity.
- Close chat and device-sync connections when their session ends, authorization expires or their route is no longer eligible.
- Keep a site-provided HTTP error page when it contains visible graphical content, even if its text is empty.
- Authorize backup folder selection and restore requests only from the current signed-in settings view. Discard stale selections after navigation or account changes.
- Read backup metadata and archive contents from the same open file. Report a prepared restore correctly if the original archive subsequently disappears or is replaced.
- Ask for explicit confirmation before a foreground tab opens an external application. Cancel is the default; background, stale and unready-route requests cannot open an app outside the profile. Auxiliary AI and sign-in views deny non-browser external navigation; ordinary web links and browser-native sign-in callbacks remain available.
- Use the selected interface language on internal overlays and accessible download controls. Clarify what the local-network and WebRTC diagnostics actually measured.

- Preserve visible server-authored HTTP error pages with valid multi-token or space-padded stylesheet relations. Truly empty responses still show the ordinary fallback page.
- Require exactly the expected platform-specific helper files and license in packaged resources, and inspect extracted Linux release archives in CI before upload.

### Updating and known limits

Back up profiles and settings before updating. Install over the existing installation rather than uninstalling first. Windows portable data remains beside the original portable executable; preserve that data directory. On Mac, use the included bilingual Install.txt and approve only the verified application when macOS asks. The Mac images have ad-hoc signatures, not Developer ID signatures or notarization. Linux needs a supported desktop, a working FUSE setup for normal AppImage launch, and a protected system keyring for encrypted secrets. Do not downgrade a profile after enabling native cookie encryption.

Published on 28 December 2026. The [release CI](https://github.com/redtied/Silas/actions/runs/52154129164) passed all eight required jobs, including the Windows installer checks, Linux packaging checks and native macOS smoke tests on Intel and Apple silicon. The [release page](https://github.com/redtied/Silas/releases/tag/v1.0.2) contains the six published binary/install and update assets. These checks cover controlled cases, not every possible real-world installation, migration, workload, or network configuration. Linux was checked in CI, not on a personal Linux desktop. Silas does not guarantee anonymity, identical diagnostic readings, or access to every website. Some graphics and site-specific compatibility issues remain.

## 1.0.1

See [public release notes](https://github.com/redtied/Silas/releases/tag/v1.0.1).
