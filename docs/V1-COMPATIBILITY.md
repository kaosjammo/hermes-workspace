# Hermes v1 compatibility

Workspace 0.1.3 targets Hermes v1.0.0, released at
`2e0157dd930767521e3f9ed1a7f61a7b59a0576d`. The existing Hermes `>=0.23.0`
minimum is retained for older installations.

## Integration changes

Native conversation reads use `persistence_assembly.profile_scope(home=...)`,
`store_exists` and an owned `open_persistence_reader` handle. Session and
compression-lineage reads use the public repositories. The captured profile is
checked independently; missing sessions, forks, uncertain lineage and foreign
handles never grant edit authority. Readers never create or migrate a native
store. The older `SessionDB` adapter is selected only when the public persistence
module is absent, never after a v1 read or dependency failure.

Hermes v1 validates arguments after pre-tool hooks. The edit schema therefore
declares the optional `_workspace_call` transport field. The native hook always
overwrites model-supplied values. The handler independently verifies the recorded
ticket, originating task/turn, operation digest, captured scope and revocation;
declaring the field does not grant model arguments authority. Extra arguments
remain rejected. Both in-process and isolated PluginHost execution are covered.

Workspace continues to register its page and navigation through the public
Desktop SDK. Hermes places the navigation entry on the redesigned rail or the
classic sidebar. Activation guidance uses the shell-independent Plugins name.
The backend and frontend manifests now consistently identify version 0.1.3.
The page header also reserves the host's native window-control width on wider
frames, keeping the Workspace menu clear of Linux/Windows caption buttons.
Compact frames retain their existing header layout.

No Workspace storage-format change is required by this port. Existing legacy run
recovery, comments, attachments, saved versions and user-only resolution remain
covered by the regression suite.

## Verification

The qualification target is Linux x64 with the released v1 source, its PM-managed
Python 3.14.9 runtime, the locked web dependencies and Workspace's exact declared
converter packages. All homes and data used by regression tests are synthetic.

- Backend suite: 360 tests passed, including native hooks, both plugin carriers,
  compression/fork identity, scoped saves, replies, Stop/recovery, Restore,
  conversions and backup/restore.
- UI/component suite: 254 tests across 41 suites passed, using v1's actual SDK
  controls where the native-control fixtures apply.
- Official v1 plugin validator: all 16 checks passed. One existing Desktop
  selector-review warning remains; validation does not replace catalogue review.
- Hermes 0.23.0 compatibility: 64 tests passed, with three explicitly v1-only
  storage integration tests skipped on that older release.
- A bounded check with the configured subscription provider passed on the v1
  agent core: requested edit and reply saved, feedback remained unresolved, the
  unrelated page was unchanged, completion was confirmed and Restore retained
  the original. Credentials stayed in memory and content was synthetic.
- Rendered Webapp and native Electron behavioural checks passed: package opt-in,
  anchored feedback, scoped edits/replies, unresolved feedback, save/reopen,
  classic and redesigned shells, narrow layout, Restore, held-stream Stop,
  delayed completion, typed database formulas and parsed backup downloads.
  Separate alternate-profile receipts confirm independent data/native threads
  and rejection of a foreign scope. Native wide/narrow pointer checks confirm
  the corrected header menu clears the caption controls without forced clicks.

Rendered qualification is cumulative across default-profile, profile-isolation
and focused native download/header receipts. Earlier harness failures are
retained; they are not relabelled as complete passing runs. The final bundle is
`9c3e9d838b25de9d091aecdd7c2bdf2223146813669a8ed1630418dadce47d43`;
the final focused header/download check exercises this bundle, while earlier
behavioural receipts precede its CSS-only caption-spacing correction.

Provider responses in the native regression tests are scripted; the separate
subscription-provider smoke is identified above. Linux results do not establish
macOS or Windows acceptance. The runtime suite preserves
unknown outcomes as unknown, including partial/provider-error paths without a
confirmed terminal callback.

The released host can briefly request `/api/sessions/workspace`, including its
messages and timeline, while restoring the plugin path before asynchronous
Desktop registration completes. These requests return 404. Workspace registers
its absolute page path and matching navigation through the documented SDK
contract; v1's `routeSessionId` only excludes contributed paths after they have
registered. Qualification retains these precise host routing warnings separately
from plugin API failures. No host routing patch or error suppression is shipped.

## Repeating the regression checks

Prepare an isolated v1 checkout and its combined Hermes/Workspace dependency
environment through Hermes PM. Build its Webapp renderer using the released
host's normal build script. Prepare this checkout's Node 26 toolchain as described
in the README, then run:

```bash
python3 scripts/qualify-v1.py \
  --host /absolute/path/to/hermes-v1.0.0 \
  --python /absolute/path/to/combined-pm-environment/bin/python \
  --node /absolute/path/to/node-26/bin/node \
  --install-state /absolute/path/to/isolated-pm-install-state \
  --output .local/v1-check-01
```

The output directory must be new. The runner verifies the host release tag,
checks runtime dependencies, uses fresh synthetic profiles and retains actual
test logs and exit codes. It installs nothing and changes no live profile.

For rendered journeys, also prepare the released host's normal Webapp and native
Desktop builds, then run `scripts/qualify-v1-webapp.mjs` with explicit `--host`,
`--python`, `--install-state`, `--runtime` and `--chromium` paths. Use `--out`
under `.local/v1-webapp/`, and add `--electron` for native Desktop. The default
journey covers both profiles; `--skip-profile` and `--profile-only` retain
explicitly separate default-profile and profile-isolation receipts. The runner
uses real package opt-in, the disk loader, SDK, gateway and plugin API, with a
synthetic loopback provider. It retains Chromium's sandbox and never reads the
user's live profiles.
