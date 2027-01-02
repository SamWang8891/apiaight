# Known issues

This page lists behaviour in this version of apiaight that is known to be wrong, incomplete or
surprising, and that is left for a later one. None of it stops normal use: lists, editors and
saves work, and APISIX still checks every write itself. Most items can be worked around in the JSON
tab, which every editor has and which always shows and edits the whole object (secrets stay
masked), or by reloading the page, which reads everything from APISIX again.

## Things you may notice

### Editing in general

- The dashboard's own checks can refuse a `$env://` or `$secret://` reference where APISIX accepts
  one (for example an SSL's `type`, or an item of `ssl_protocols`). Enter the reference in the JSON
  tab and use Save anyway, which lets APISIX decide. A route's host is no such place: APISIX stores
  a reference there but never looks it up, so the route matches nothing. A plugin's form
  takes references in its text fields and lists.
- APISIX keeps 14 significant digits of a number: it stores 123456789012345 as 1.2345678901234e+14,
  in any field. The dashboard refuses only a number it can't send exactly itself (from 16 or 17
  digits on), so a shorter one is saved as you wrote it and comes back rounded. Keep numbers to 14
  digits. A plugin's field that takes text too (a header's value, a limit) is not affected when you
  type in its form: a longer number is sent there as text, which APISIX keeps.
- After Duplicate, a copied multi-line secret (a secret manager's key, a plugin's key) reads "A new
  value was entered, not shown", and a copied upstream TLS client key reads "A new private key was
  entered, not shown". It is the copied value.
- When the answer to a save with a new private key is lost (a network error, a proxy's timeout), the next
  save may say that someone else changed the object, or that the ID of a new one is taken. The change may
  be your own: APISIX never shows a stored key as it was sent, so the dashboard can't tell. If the
  rest of what it shows is yours, overwrite it. For a new object, open the one that has the ID.
- The other way round, when someone else stores exactly what a save of yours with a lost answer had sent,
  the dashboard takes it for that save, and your next save overwrites it without asking.
- Text copied out of View JSON with the quotes around it is not found by a list's search when it holds
  both a quote (`\"`) and a line break (`\n`), as a script can. Copy it without the outer quotes.
- When the line "Can't reach the Admin API" over a page comes or goes, a table under it moves by more than a
  row. A click on a status switch in that very moment can switch the object next to the one you meant.
  So can the first click on a page just opened, in the moment the line "Still looking through plugin
  settings…" over a searched list goes, and a slow double click with a turn of the wheel in it.

### Private keys

apiaight hides a PEM private key wherever APISIX expects one (an SSL's keys, an upstream's
`client_key` and the like), in every JSON view and every Copy, wherever the key sits in the value,
and in every field of a plugin form generated from its schema. Forms say "not shown" in words; JSON
views show dots in its place, and that is what Copy copies; search ignores key text. While you type
or paste a key it stays visible until you leave that box or JSON view, and after you leave a JSON
view that held one, Undo no longer goes back past that moment. Where it is not hidden, and the other
known gaps:

- Not hidden, by decision:
  - a private key used as a property name (a header name in a map, for example) is shown and copied
    like any other name; typed as a name in a JSON view, it is replaced when you leave the view, and
    that text cannot be saved until you take it out;
  - a key stored in a plugin's run options (its error response or its filter) is shown as that
    field's text, locked and editing;
  - a key pasted into a list of short values (a route's hosts, for example) is split at its spaces
    and line breaks, and the parts the list accepts become entries, shown like any other: none of
    them is recognised as a key;
  - the other fields of the editors show what they hold as text: a private key stored in a route's
    description is shown in that field and in the routes list, and the same goes for a name, a
    route's script or filter function, and an upstream's fields.

  Keep keys out of these places.
- Some fields keep what you typed as it is after you leave them, whether they take it or refuse it:
  a key/value list (labels, headers), an upstream's node addresses, a route's conditions builder, and
  a plugin's run options written as JSON. A private key typed or pasted there stays visible, and the
  message shown when you try to save can quote it (a key used twice, an address used twice, a
  condition value that is not a number). Remove it before you leave the field.
- A PGP private key (`-----BEGIN PGP PRIVATE KEY BLOCK-----`) is not recognised as one: it is shown
  and copied like any other text, unless its field is a secret one, which is masked until you press
  Show secrets.
- A private key inside the text of a certificate is refused when you save: in an SSL's certificates and
  in the client and CA certificates of an upstream, one inside a route, a service or a stream route
  included, also from the JSON tab and without Save anyway. APISIX would store it unencrypted and return
  it to everyone who can read the Admin API. One that another client stored there stays until you replace
  that text, and every other change still saves: the form says so; replace the text, and the key with it.
- That check does not reach an upstream inside a plugin (`traffic-split`), where APISIX stores and
  returns even the upstream's `client_key` unencrypted. Use an upstream object and its id there.
- The last lines of a private key without its first line are recognised only in the certificates of an
  SSL's form tabs and of the upstream form, which refuse and hide them, and when you save an SSL or an
  upstream. Every other place, the JSON views and Copy included, shows them as text, so an SSL or an
  upstream that another client stored with them shows them in its JSON. An RSA key can be worked out from
  them, and everyone who can read the Admin API can read them: take them out of the certificate and
  replace the key.
- In a JSON view whose text has an unmatched quote somewhere before the key, a key whose dashes are
  written as `\u002d` escapes stays visible after you leave the view. Fix the quote, or use Discard.
- In a plugin form, a private key that is cut short (a BEGIN line but no END line) is taken as it
  is: the box closes, reads "A new value was entered, not shown", and Save sends the incomplete key.
  The SSL editor refuses such a key. Paste the whole key.
- Text that only quotes the first line of a private key (`-----BEGIN PRIVATE KEY-----`), in
  instructions for example, is treated as a key from that line to its end: it is not shown, and the
  JSON views mask it from that line on.

### On a phone

- The phone layout was tried in Chromium and WebKit set up as phones, not yet on a real one. If the
  on-screen keyboard covers something, or a field does not bring it up, please open an issue.
- A long press does not select the text on a card, because the whole card is a link. Copy an ID with
  the button beside it, and anything else from View JSON in the card's menu.
- A tablet wider than 768 px gets the desktop's layout.
- Reloading a list while other lists are still loading can put it back about 100 px too far down: the
  requests cut off by the reload show "Can't reach the Admin API" for a moment as the page goes, and
  the place is kept with that line in it.

### Routes

- Grouped by host, the routes list can say "No certificate is served for" an IP address. That holds
  only when APISIX has no `apisix.ssl.fallback_sni`, which the dashboard cannot read.

### Plugins

- APISIX refuses a plugin's invalid `_meta.filter` with the same message as a route's invalid `vars`,
  and does not name the plugin. When a route has both, or several plugins have a filter, the dashboard
  can't tell which one it is: check each.
- Secrets are masked by field: those APISIX encrypts, and text whose name says it is one, also as a
  header (`Authorization`, `Cookie`, `X-Api-Key`, a password, a token). One that is only part of a
  longer text is shown like the rest of it: a header written as one line (`Authorization: Basic …`
  among an active check's request headers), a password or key in a URL, a value inside an external
  plugin's configuration or a script.
- The lists, and At a glance on a route, show a plugin that this APISIX has not loaded like one that
  runs. The object's Plugins tab says which ones are not loaded.
- In a plugin's form, an optional text box that you clear removes the setting, and an empty text that
  is stored reads as not set. Where empty text does something of its own (`body` in
  `response-rewrite` empties the response), set it in the plugin's JSON view.
- Up to version 1.2.0, a plugin's form saved two kinds of settings in another type than was meant: an
  ID made of digits as a number (`proto_id` in `grpc-transcode`, which then does nothing; the IDs in
  `traffic-split`), and the options under `override.request_body` in `ai-proxy` and `ai-proxy-multi`
  as text, which an LLM's API may refuse. What is stored stays as it is until you correct it: the
  form says so beside the setting, but no list shows which objects have one.
- A plugin of your own whose schema combines defaults with `dependencies` can be judged otherwise by
  the form than by APISIX. Save anyway lets APISIX decide.

### Upstreams

- In the map form of the node list (`{"host:port": weight}`), a host made only of digits, with no
  port, is taken only when you press Enter (or paste several addresses), and its node then moves to
  the top of the list: the browser always puts such an address first. What you were typing in other
  rows stays with its node.
- Passive health checks stored without settings count failed connections on stream routes. Where only
  stream routes use an upstream, or a service's own, and its scheme is not set, its form, At a glance and
  the Upstreams list still call such checks incomplete. Setting the scheme (tcp, tls or udp) settles it.
- The Share of a node can be far off when several nodes have the same host name and different weights:
  of four at one name with the weights 5, 3, 1 and 1, the first got 599 of 600 requests. By IP address,
  the shares are exact. APISIX puts nodes of one name in a changing order and starts a new round each time.

### SSL certificates

- Removing an additional certificate pair asks for no confirmation, although every other additional
  pair's private key must then be entered again.
- When two certificates at the same wildcard level match a host and only one passes APISIX's check
  after matching, the dashboard names that one; APISIX checks only the one it loaded first, so it
  may serve that certificate or none.

### Consumers and credentials

- The "Still signs in", "Still used" and "Always on" labels on auth entries are sometimes too
  definite:
  - an entry with a `$secret://` or `$env://` reference does not say that APISIX skips it when a
    reference does not resolve;
  - before the plugin list has loaded, or if it failed, a built-in auth plugin is taken to sign in,
    even one this APISIX has turned off in its configuration.
- An ldap-auth-advanced entry does not mention that a route with `consumer_required: false` signs
  LDAP users in without any consumer entry.

### Keyboard and screen readers

- A toast that comes back from waiting is shown first but comes last in Tab order.
- The header's Search button, a plugin card's head, a plugin in the list of Add plugin and a collapsible
  section's head show more text than their accessible name, which is only "Search", the plugin's name or
  the section's title (the shortcut, the plugin's summary and category, or the section's summary come as a
  description or a keyboard shortcut). With speech input, say just that name.

### The Docker server

- When APISIX does not answer the server's connection attempts at all, the error can take about
  30 seconds to appear: the server waits up to 10 seconds for each connection, and the app tries
  three times before it shows the error. Through an SSH tunnel whose SSH machine has gone silent it
  can take about a minute.

## Limits by design

- **A read-only (viewer) key is recognised only after APISIX refuses a write.** APISIX has no call
  that tells a client which role its key has, so New and Edit are offered until the first refused
  write. From then on the connection shows as read-only and no further write is sent, until the
  page is reloaded or you connect with another key.
- **Consumer credentials are not in the command palette's search.** The palette does not fetch
  them. Open the consumer to find its credentials.
- **The Admin API must answer in its v3 format** (`deployment.admin.admin_api_version: v3`,
  APISIX 3.20's default). apiaight cannot read the older v2 format; the Connect page says so and
  names the setting.
- **In Docker mode the Content-Security-Policy allows `'unsafe-eval'`.** The form validator compiles
  each JSON schema your APISIX reports into a function, in the browser; without it the plugin forms
  lose their checks and their conditional fields. Dropping it needs a validator that checks schemas
  without generating code.
- **The single file and the static folder have no Content-Security-Policy of their own.** No
  apiaight server sends them headers; the static folder gets whatever your web server adds.
- **Everything is loaded into the browser**, which suits up to a few thousand objects per type.
- **Some of APISIX's checks run only when you save.** The browser's checks of plugin configs cover
  what JSON Schema can express; APISIX's own check on save has the final word.
- **Only what the Admin API offers:** no metrics, logs or traffic data, no editing of APISIX's
  `config.yaml`, and no user accounts (access is whatever the admin key allows).
- **The Docker server's connection to an `https://` Admin API** always checks APISIX's certificate
  and host name; the check cannot be switched off. It presents no client certificate, so an Admin
  API that requires one is not supported.
- **The Docker server ignores `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`** and always connects to
  APISIX directly.
- **Without Basic auth, the Docker server answers only requests for IP addresses, `localhost` and
  the names in `ALLOWED_HOSTS`**, so that a domain resolving to it (DNS rebinding) gets nothing.
- **APISIX 2.x and the standalone (YAML) mode are not supported.** apiaight is developed and tested
  against APISIX 3.20 with the etcd-backed Admin API.

## For maintainers

Paths are relative to the repository root.

**API client, connection, shell**
- `web/src/App.tsx` creates the router in a `useState` initialiser, so StrictMode builds two.
- `web/index.html` has a hard-coded `<title>`, not one from `t()`.
- `web/src/shell/CommandPalette.tsx` fetches plugin metadata, protos and secrets even for kinds this
  APISIX does not support.
- An id containing a literal `%2F` reaches the page as `/`: React Router's `matchPath` turns `%2F`
  in a decoded parameter into `/` (read by `useParams()` in `web/src/router/routeElements.tsx`).
  Only a secret's id can hold one, as APISIX checks every other id against a pattern without `%`. The
  create page refuses it (`secretIdProblem`, `web/src/resources/secrets/validate.ts`); a secret that
  another client stored under such an id is listed, but its page says that it was not found.
- The client does not read `X-API-VERSION`; it recognises the v2 format from the response's shape
  (`isV2Format`, `web/src/api/client.ts`), since a proxy can drop headers.
- The client has five reads out at a time (`READS_AT_ONCE`, `web/src/api/client.ts`), but a browser
  shares its six connections to a host among all tabs. While several tabs load long lists on a slow
  line, a request can still wait in the browser, where its 60 seconds run.

**Kit, schema form, plugin forms**
- `web/src/ui/codemirror/CodeEditorImpl.tsx` rebuilds the JSON language support, schema lint and
  completion included, whenever the `jsonSchema` prop's identity changes. The Ajv compile is cached
  per schema object (`web/src/schema/ajv.ts`), so a caller that passes a new but equal schema still
  recompiles; today's callers pass stable schemas.
- Lint messages in `web/src/ui/codemirror/jsonSchema.ts` (`describe`, from `errorMessage` in
  `web/src/schema/ajv.ts`) bypass `t()`.
- Ajv applies keywords beside a `$ref` (APISIX's Lua validator ignores them) and a schema-valued
  `propertyNames` (the Lua validator handles only `true` / `false`); neither occurs in the 3.20
  schemas.
- `fieldErrors` (`web/src/schema/ajv.ts`) runs `withDefaults` twice per call; the stream-route
  editor also fetches the http plugin set (`web/src/editor/Editor.tsx`).
- `web/src/plugins/PluginCard.tsx` `docsUrl` does not `encodeURIComponent` the plugin name.
- `web/src/ui/entryRows.ts` `entriesOf` emits integer-like keys (`"10"`, `"2"`) in JavaScript's
  object order, not row order; harmless to APISIX, but the kit says "row order".
- `web/src/ui/entryRows.ts`: when two held rows keep the same key, the earlier row's entry wins,
  which can bring back an older value; the most recently committed should win.
- `web/src/editor/Editor.tsx`: `env` depends on the typed id, so every keystroke in an ID field
  reruns the whole validation, Ajv plugin checks included.
- `asLuaTables` (`web/src/schema/ajv.ts`) turns together the empty-table places whose error lies
  outside every `anyOf`, `oneOf`, `not`, `if` / `then` / `else` and `contains`, and turns a place
  inside one of those alone, in a round that has none of the first kind. A value with many empty
  tables under a failing combinator therefore costs one check per place.
- `web/src/schema-form/fields/MapField.tsx` is 455 lines; the rows (`MapRows` and what only it uses)
  would fit a file of their own.

**Lists and tables**
- `useTableState` (`web/src/table/tableState.ts`) writes `localStorage` inside a state updater.
- `web/src/table/Toolbar.tsx`: the `data-view-control` marker covers the whole toolbar, including
  the `toolbarExtra` slot, so the locked-controls test helper would skip a write control added
  there.

**Editor frame**
- `web/src/editor/Editor.tsx` is over 600 lines, past 400; the next seam is the save function's result
  handling. `RemovedNotice` copies `MissingEditor`'s notice markup (both in
  `web/src/editor/EditorFrame.tsx`).
- `web/src/editor/headerStatus.ts` `useHeaderStatus` is named like a hook but is not one.

**Upstream form**
- `web/src/upstream/fields.tsx` is over 500 lines; `PemField`, `keyWhy` and `UploadButton` would fit a
  file of their own.

**Routes**
- `web/src/resources/routes/MatchingTab.tsx` and `web/src/resources/routes/VarsBuilder.tsx` use kit
  class names and a raw `<input className="ui-input">` instead of kit components.
- `web/src/resources/routes/VarsBuilder.tsx` `OPERATOR_OPTIONS` calls `t()` once at module load.

**SSL certificates**
- `web/src/resources/ssls/usage.ts` `sniNames` / `typeOf` repeat the rules of `sniList` /
  `servedToClients` in `web/src/resources/resolve.ts` without the normalising.
- A CA, or a new SSL's certificate (a duplicate's included), whose text is a reference followed by
  more text is held from the moment the tab mounts, so every save is refused while that tab is open:
  `CertBox` (`web/src/resources/ssls/PemBoxes.tsx`) starts with the value as its text, and
  `heldWhy` (`pemBox.ts`) refuses it.
- The key/certificate comparison reduces EC points to x and parity, so an off-curve point can read
  "matches" (`web/src/resources/ssls/publicKey.ts`; OpenSSL refuses such a certificate anyway).
- An IPv4 SNI with a trailing dot (`10.0.0.1.`) is matched as a DNS name
  (`web/src/resources/ssls/sniCover.ts`).
- `ipValue` (`web/src/resources/ssls/sniCover.ts`) accepts a dotted-quad tail outside the last group
  and reads `010.0.0.1` as decimal; it cannot make a real SAN cover a wrong SNI.

**Private keys**
- Where the gaps listed under "Private keys" above sit: the fields that show text as typed
  (`web/src/resources/MetaFields.tsx` name and desc, `web/src/resources/routes/AdvancedTab.tsx`
  script, `web/src/resources/routes/MatchingTab.tsx` filter_func, `NameDescCell` in
  `web/src/resources/cells.tsx`, the upstream form's text fields) never call `holdsPrivateKey`, nor
  does `web/src/plugins/MetaForm.tsx` for `_meta.error_response` and `_meta.filter`;
  `hideNeverShown` and `veilValue` walk values, never property names; the shared detection
  (`holdsPrivateKey` / `withoutPrivateKeys`, exported from `web/src/schema/secrets.ts`) needs
  `PRIVATE KEY-----`, which a PGP block's first line lacks, and runs a block with no END line to
  the end of the text, so a half key in a form field is masked and saved as typed
  (`web/src/schema-form/fields/StringField.tsx`, `SecretText.tsx`) and quoted prose is masked from
  its BEGIN line on; `web/src/ui/TagInput.tsx` splits a paste at white space and commas (a list of
  free text: at its line ends) before anything looks for a key.
- Text typed and kept as it is, refused or not, is never masked on leaving in
  `web/src/ui/KeyValueInput.tsx` (`ui.pending.duplicateKey` quotes a repeated key),
  `web/src/upstream/NodesTable.tsx` (`up.pending.duplicate` quotes the address as typed),
  `web/src/resources/routes/VarsBuilder.tsx` (`rt.vars.held.notNumber`, built in
  `web/src/resources/routes/vars.ts`, quotes the value; its JSON view keeps text that does not parse,
  under the parser's message) and `JsonValue` in `web/src/plugins/MetaForm.tsx`, unlike the PEM
  fields and the JSON views, which mask key material when they are left.
- `veilTypedText` (`web/src/schema/keyNotes.ts`), in its last pass over the raw text, tests that text
  only: a BEGIN line whose dashes are `\u` escapes, in a string the lenient reader (`literalsOf`)
  misread after an unbalanced quote, is not veiled. Match a BEGIN line whose characters may be written
  as `\u00XX` there.
- `veilTypedText` rewrites a string that held a key as `JSON.stringify` of its lenient decoding, so
  other text in that string changes too: an invalid escape (`"C:\xyz <key>"`) becomes an escaped
  backslash.
- `refusalOf` accepts a note at any path that differs from its own only in array indices
  (`sameButIndices`), for every array alike: in a list used as a tuple (a route's `vars`,
  `[[name, op, value]]`), a note made at `vars.0.2` may stand at `vars.0.0`. A key still cannot
  reach a field of another name.
- `veilValue` reuses a note only at the path it was made at, so after a reorder of list elements
  holding keys the JSON tab's Format turns on once and mints new notes for the moved keys; nothing
  sent changes.
- `web/src/schema/keyNotes.ts` is 439 lines; the leave veil (`literalsOf`, `decode`,
  `veilTypedText`) could move to a module of its own (for example `web/src/schema/typedKeys.ts`).

**Duplicated code**
- `idOf` (`web/src/resources/resolve.ts` and nine other files), `groupOf`
  (`web/src/resources/consumers/filters.ts`, the same rule for group ids), `time` (in
  `web/src/resources/timeColumns.tsx` and eight columns files), `Mono`
  (`web/src/resources/Overview.tsx`, `web/src/resources/routes/GeneralTab.tsx`), `text` (the three
  stream-route tab files,
  `web/src/resources/MetaFields.tsx`, `web/src/resources/routes/GeneralTab.tsx`), `servicePlugins as
  ownPlugins` imported across folders, and the Show/Hide secrets button in four places
  (`web/src/editor/JsonTab.tsx`, `web/src/plugins/ConfigJson.tsx`, `web/src/pages/RowActions.tsx`,
  `web/src/editor/ConflictDialog.tsx`).
- `web/src/resources/plugin_configs/UsedByTab.tsx` copies the embedded users table of
  `web/src/resources/services/RoutesTab.tsx`.
- Three "is the user typing" tests (`web/src/shell/usePaletteHotkey.ts`, `web/src/table/SearchBox.tsx`,
  `web/src/editor/useEditorKeys.ts`) and two lists of Ctx kinds (`CTX_LIST` in
  `web/src/shell/CommandPalette.tsx`, `CTX_LISTS` in `web/src/resources/resolve.ts`).

**Text**
- JSON type names reach user-visible messages raw (`'object'`, `types.join(' | ')` in
  `web/src/editor/JsonTab.tsx`, `web/src/plugins/ConfigJson.tsx`,
  `web/src/schema-form/fields/JsonField.tsx`); they should go through `t()` ("a JSON object", "a
  list").
- Host names quoted inside sentences (the SNI note, the duplicate-SNI note) are in the body font, not
  monospace; this needs rich interpolation in i18n.
- No test checks that every key in `web/src/i18n/en.ts` is used.
- Word order fixed in code instead of `web/src/i18n/en.ts`: `web/src/editor/EditorHeader.tsx` (the
  owner's kind before its link), `web/src/resources/cells.tsx` (`${name}: ${reason}`).

**Accessibility**
- The header's Search button (`web/src/shell/Header.tsx`), a plugin card's head
  (`web/src/plugins/PluginCard.tsx`) and a `Section` head (`web/src/resources/Section.tsx`) hold
  their shortcut hint, summary and category inside the button, so the visible text is longer than
  the accessible name (axe `label-content-name-mismatch`); `web/e2e/a11y.spec.ts` excludes that rule
  for these three controls (`NAMED_BY_TITLE`). Move those parts into siblings referenced by
  `aria-describedby`, keeping every accessible name, then drop the exclusion.

**Docker server**
- Answers that `net/http` writes before the handler runs (400, 431) carry no `X-Apiaight-Refusal`
  marker.
- `server/proxy.go` `bodyErrorReason`: a body cut off inside its trailer is logged as `malformed`,
  not `truncated` (a log category only).

**Tests**
- `web/src/ui/Menu.tsx` has no focused behaviour test of its own (keyboard activation, focus
  return, dismissal); other tests only use it.
- `web/src/test/reactProps.ts` reads React DOM's internal `__reactProps$*` key.
- `web/src/resources/stream_routes/inherit.test.tsx` has no "no service" row in its inheritance
  table.
- `web/src/editor/save.test.ts` swaps `AdminClient`'s private `fetchImpl` for one case.
- PEM box property tests: `web/src/resources/ssls/pemBoxes.page.property.test.tsx` asserts the
  counts of the certificate box's actions only, so not that `keep` and `remove` ran, and judges
  holds only at saves; in `pemBoxes.property.test.tsx` the dialog's `save` does not press the primary
  button when the model says not ready.
- No example test presses Keep the entered key while the key box holds text: the rule-9 test in
  `web/src/resources/ssls/tabs.test.tsx` presses it over an empty box, and only the property test's
  `keep` action covers the other case.
- No test for a hidden required-value problem inside a closed `Section` opening on a refused Create;
  it works by reading.
- `web/src/test/fakeAdmin.ts` takes any secret id shape.
- Command palette: no tests for the leave question while the editor holds unfinished input, a
  private-key block in `client.ca`, a stream route's inline `tls.client_key`, or "/" pressed inside
  the code editor.
- `server/proxy_test.go` depends on `apisix.invalid` not resolving, and nothing exercises the
  `http.Server.ErrorLog` wired to slog in `server/main.go`.

**Dev tooling**
- `dev/*.mjs` are not linted: `web/eslint.config.js` covers `web/` only.
