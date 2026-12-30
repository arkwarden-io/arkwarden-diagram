<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-white.svg">
  <img alt="ArkWarden" src="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-black.svg" width="240">
</picture>

# ArkWarden Diagram

**ArkWarden Diagram** turns a plain-English brief, a Mermaid flowchart or `architecture-beta` diagram, or an architecture picture into reviewed
Terraform or OpenTofu for AWS, Azure and Google Cloud, and reads Terraform back into a diagram, through one auditable internal model.
This repository holds the TypeScript engine that does it, a command line over that engine, and a GitHub
Action that keeps a repository's Terraform in line with a model file.

ArkWarden Diagram draws; [ArkWarden Blastmap](https://github.com/arkwarden-io/arkwarden-blastmap) explains impact.

See what it draws on the [product page](https://arkwarden.io/products/diagram?utm_source=github-readme&utm_campaign=diagram), or read the [guide](https://arkwarden.io/docs/diagram?utm_source=github-readme&utm_campaign=diagram).

> Licensed under [AGPL-3.0-only](./LICENSE). The JSON Schemas under [`schemas/`](schemas/) are Apache-2.0.
>
> A commercial licence is also available for organisations that cannot use ArkWarden Diagram under the AGPL, for example to embed it in a closed-source product or to run a modified version as a service without publishing the changes. Contact contact@arkwarden.io.

## What is here

| Path | What it is |
| --- | --- |
| [`packages/engine`](packages/engine) | `@arkwarden/diagram-engine`: the model and kind registry, the Terraform/OpenTofu emitter, the HCL parser, Mermaid import, verifier, explainer, evidence receipts, layout and SVG export. Pure functions: models, signing and logging come in through ports. |
| [`packages/cli`](packages/cli) | `arkwarden-diagram`: the command line, bundled into one file with no runtime dependencies. |
| [`action`](action) | The GitHub Action, one committed bundle, and `action/install-cli`, the action that installs a released command line. See [`action/README.md`](action/README.md). |
| [`schemas`](schemas) | JSON Schemas for the model (`diagram.model/v1`) and the evidence receipt (`diagram.receipt/v5`, with `v4`, `v3` and `v2` kept for receipts already issued), generated from the engine's zod schemas. |
| [`scripts`](scripts) | The release gates (generated-Terraform validation, module-interface check, schema generation) and the provider-version refresher. |

The engine is deterministic: keyword compose, HCL parse and template emit, with no model call and no
key. Words, diagram and code never drift because all three flow through one internal model
(`packages/engine/src/model.ts`), and every Terraform resource comes from the registry in
`packages/engine/src/kinds.ts`. The engine also has a managed-inference path (a forced tool call over a
`ModelClient` port, plus diagram reading from a picture) that a host binds to its own gateway and spend
cap; the CLI does not use it yet.

Nothing here runs a service. Nothing is published to a registry yet: install the command line from a GitHub release, or from source.

## Install

You need Node.js 24 or later. Each `v<version>` tag publishes a
[GitHub release](https://github.com/arkwarden-io/arkwarden-diagram/releases) with the command line as one file, with no
runtime dependencies, beside a `SHA256SUMS` file:

```bash
version=0.2.6 # x-release-please-version
curl --fail --location --proto '=https' --tlsv1.2 --remote-name \
  "https://github.com/arkwarden-io/arkwarden-diagram/releases/download/v${version}/arkwarden-diagram-${version}.mjs"
echo "<sha256 from the release's SHA256SUMS>  arkwarden-diagram-${version}.mjs" | sha256sum --check --strict
gh attestation verify "arkwarden-diagram-${version}.mjs" --repo arkwarden-io/arkwarden-diagram \
  --signer-workflow arkwarden-io/arkwarden-diagram/.github/workflows/release-cli.yml \
  --source-ref "refs/tags/v${version}"
node "arkwarden-diagram-${version}.mjs" --help
```

Keep the SHA-256 where you pin the version (in a workflow, a lockfile or a script), not only on the release
page, so a changed asset fails the check instead of running. The attestation is signed by this repository's
`release-cli.yml` workflow and names the tag it ran for, so it shows that the file came from that tag's source.

In another repository's workflow, `arkwarden-io/arkwarden-diagram/action/install-cli@<full commit SHA>` does the
download, both checks and puts `arkwarden-diagram` on `PATH`; it needs Node 24 on the runner and a Linux or macOS runner:

```yaml
- uses: actions/setup-node@<full commit SHA>
  with:
    node-version: "24"
- uses: arkwarden-io/arkwarden-diagram/action/install-cli@<full commit SHA>
  with:
    version: "0.2.6" # x-release-please-version
    sha256: "<sha256 from the release's SHA256SUMS>"
    # verify-attestation: "true" (default) fails the step when `gh attestation verify` fails
- run: arkwarden-diagram generate --mermaid diagram.mmd -o infra/
```

## Install from source

You need Node.js 24 or later and npm. Terraform or OpenTofu is only needed for the formatting check
and the generated-Terraform gate.

```bash
npm ci
npm run build:packages
node packages/cli/dist/arkwarden-diagram.mjs --help
```

## Command line

`arkwarden-diagram` runs offline with no model and no account. `generate` writes Terraform or OpenTofu for AWS, Azure or Google Cloud (`--cloud aws|azure|gcp`; without the flag it uses the cloud the brief names, else Azure).

```bash
arkwarden-diagram generate --prompt "A web app with a Postgres database" --cloud aws -o out/   # Terraform + model.json
arkwarden-diagram generate --mermaid diagram.mmd --tofu -o out/                               # from a Mermaid flowchart or architecture-beta diagram
arkwarden-diagram parse infra/ -o model.json                                                  # Terraform -> model
arkwarden-diagram render model.json -o diagram.svg                                             # --theme light for a light picture (dark is the default)
arkwarden-diagram explain model.json                                                          # plain-English description
arkwarden-diagram graph graph.json -o estate.svg                                              # an existing estate, from ArkWarden Import
arkwarden-diagram verify bundle/ --key signer.pem                                             # offline receipt check
```

`parse` keeps what the inspector shows of a component, not every argument. Settings it reads and does not keep
(size, high availability, backups, version, protection, time limits) are named on stderr as `not kept: aws_db_instance.main:
instance_class = db.r7g.2xlarge (size)`; the model holds their names only, never their values. A component read
from one cloud's code and written for another is always marked for review: the result is a starting point, not a migration.
A Kubernetes cluster is built for Google Cloud (GKE); for AWS and Azure it is reported as left out, not swapped for their container service.

[`examples/design.mmd`](examples/design.mmd) is a small design to try: `arkwarden-diagram generate --mermaid examples/design.mmd --cloud aws -o infra`.

`verify` reports "verified" only when the content hash recomputed from `model.json` and `plan/`
matches **and** the receipt's signature verifies against a public key you hold: `--key signer.pem`,
or `--trust keys.json` (a JSON object of key id to PEM, picked by the receipt's key id). The key must
come from outside the bundle; `signing-key.pem` inside it is never used, since whoever alters a
bundle can swap the key. An unsigned receipt fails; `--allow-unsigned` checks the hashes only and
prints `UNSIGNED`, which is not a pass.

Exit status is 0 on success, 1 when a command fails (including a receipt that does not verify) and 2
for bad arguments; `--json` prints a machine-readable result where it helps.

## Mermaid architecture diagrams

`arkwarden-diagram generate --mermaid <file>` reads a flowchart or an `architecture-beta` diagram, chosen by the
file's first line. Both go through the same registry: a service's label is matched to a resource kind
as a flowchart box's is, every edge becomes a connection you own, and a service that matches nothing
stays on the diagram as a flagged generic component. Nothing is guessed and nothing is fetched.

In a flowchart, nodes, `@{ }` properties, arrows, chains, `&` groups and `;` separators are read. An invisible link
(`~~~`) keeps both nodes and draws no connection. Styling, classes, click handlers and subgraph boundaries are skipped,
and the members of a subgraph are kept. Any other line that cannot be read stops the run with an error that names the
line.

| Syntax | What ArkWarden Diagram does |
| --- | --- |
| `service id(icon)[Title]` | A component. The title decides the kind; the icon never does. |
| Icon `internet` | The model's internet node. |
| Icons `cloud`, `database`, `disk`, `server` | Shape only, so the title decides. No warning. |
| Any other icon (`logos:aws-lambda`, `aws:ec2`) | A flagged generic component, not matched by its title, with a warning. ArkWarden Diagram has no icon-to-resource map to trust, so it does not invent one. |
| `group id(icon)[Title] (in parent)` | Read for nesting, then dropped with a warning: the model has no groups. Its services are kept. |
| `junction id (in parent)` | Not a component. Every edge into it is joined to every edge out of it. A junction with edges on one side only joins nothing and warns. |
| `a:R -- L:b`, `-->`, `<--` | An edge from the left operand to the right one (`<--` reverses it). `<-->` keeps one edge, left to right, and warns. The sides `L`/`R`/`T`/`B` are validated but only steer Mermaid's drawing. `a{group}` is accepted for a service in a group. |
| `title`, `accTitle`, `accDescr`, `%%` comments | Ignored. |

A line it cannot read, an unknown or later-declared id, a group named as an edge end, a duplicate id or
a diagram with no services is an error that names the line (exit status 1), not a partial import.
Warnings print to stderr as `warning: …` and are in the `notes` of `--json`.

## GitHub Action

`arkwarden-io/arkwarden-diagram@<full commit SHA>` regenerates the Terraform from a `diagram.json`
model file and fails the check when the committed Terraform differs, or writes the files. On a pull
request it posts one comment with the model diff as a Mermaid diagram. Usage, inputs, outputs and the
security notes are in [`action/README.md`](action/README.md).

## Graph rendering

`arkwarden-diagram graph` draws an estate that already exists, from the `graph/v1` document
`arkwarden-import export --schema graph` writes, or the lossy one `arkwarden-graph export graph` writes from a snapshot (its JSON Schema is vendored in
[`schemas/vendor/arkwarden-import/`](schemas/vendor/arkwarden-import/)). It is the one diagram renderer
for pull request comments and for the platform's web app: the same document gives the same bytes,
whatever order it lists its nodes in.

```bash
arkwarden-diagram graph graph.json -o estate.svg                       # SVG (default); --format drawio | mermaid | json
arkwarden-diagram graph graph.json -f drawio -o estate.drawio          # a file diagrams.net opens and edits
arkwarden-diagram graph graph.json --base main/graph.json              # mark what was added, removed, changed
arkwarden-diagram graph graph.json --base main/graph.json --delta      # only the changes and one reference of context
arkwarden-diagram graph graph.json --findings ocsf-findings.json       # lay findings over it
arkwarden-diagram graph graph.json --level services                     # "Lambda x12" instead of twelve cards
arkwarden-diagram graph graph.json --level overview                     # one card per group, counted by category
arkwarden-diagram graph graph.json --focus n28 --hops 2                 # one node and what is within 2 references of it
arkwarden-diagram graph graph.json --view network                       # accounts, VPCs, subnets and what is placed in them
arkwarden-diagram graph graph.json --view security                      # identity and security resources and what touches them
arkwarden-diagram graph graph.json --theme light                         # the light look, for SVG and draw.io (dark is the default)
```

An account (or subscription, or project) is a box, an environment is a box inside it when the graph
names the environment of its roots, a module call is a box inside that, and an arrow runs from a
resource to what it refers to. **Glue is hidden**: attachments and associations
(`*_attachment`, `*_association`), `aws_iam_role_policy` and its kin, Google IAM bindings,
`random_*`, `time_*`, `null_resource`, `terraform_data`; a line that went through one still joins
the two ends, and the footer counts what was hidden. The rule is `DEFAULT_GLUE`, which
`projectGraph` takes a replacement for (`glue: false` hides nothing; the CLI has `--show-glue`,
`--hide` and `--keep`).

**Layout.** The picture is laid out from a single fixed order, so the same estate always gives the same
bytes (SVG, Mermaid and the JSON view alike), however the document lists its nodes and edges:

1. the scope (by account, subscription or project ID),
2. then the environment (by name),
3. then the module call (by its address, `module.<name>`),
4. then the resource (by its Terraform address),
5. then the root it was generated in, and last the resource's type and ID.

A resource in no module call has no module path, so it comes before the ones in a module call. Environments are boxes inside a scope, side by side; a
reference between two environments (or two scopes) is drawn as a line across the boxes in the SVG and as
an arrow between the two cards in Mermaid, so it stays readable whichever environments it joins.

When the graph is missing a field the layout still works:

- **No environment.** A graph that names no environment has no environment boxes (that level is skipped). In
  a graph where only some roots name one, a node with none sits directly in its scope, beside the
  environment boxes; there is no "unassigned" box.
- **No address.** The address is used only when the graph keeps addresses as they are
  (`redaction.addresses: plain`). A hashed address says nothing about order, and a dropped one (or a graph
  from before addresses) has none, so the order falls back to the key (account, type, ID), as it did
  before addresses. The same goes for roots.
- **Hashed IDs.** `--hash-ids` and `--drop-addresses` documents render the same way; a hashed ID is shown by
  its first eight characters.
- **Delta view.** With `--delta` only the changed cards and the cards one reference away are drawn, with
  the scope, environment and module boxes they sit in and no others, in the same order as the full picture.

Findings are placed by what `graph/v1` can name: a resource by its `type` and `id`, or by its Terraform
address when the graph keeps addresses (`redaction.addresses: plain`; a module call by `module.<name>`), a scope
by its `account`. ArkWarden Import's `ocsf-findings` land on the account of the root they were found in.
The same address recurs in every root, so a finding with only an address is placed when exactly one node
has it, narrowed by the finding's `account`, `environment` and `root` when it names them (a node's `root` is the
root it was generated in, so the same address in two roots of one environment, such as two regions, is told apart by it).
A finding that cannot be
placed that way (a hashed or dropped address, or an address several nodes share) is counted as not placed,
even when it names an account, unless the caller resolves it (`resolveAddress`), never guessed at. Only a
finding that names no resource at all lands on its account's scope.

With `--base`, a node that moved to another root is shown as changed, but only when both graphs keep
their roots as they are (`redaction.addresses` `plain`). A root move is not shown when either side's roots are hashed or
dropped, or when either side predates roots: two hash keys cannot be compared, and a graph without roots
has nothing to compare.

**Levels.** `--level` (`level` in code) chooses how much is drawn, and every format and the layout follow it.
`detailed` (the default) is a card per resource. `services` merges, inside each box, the resources of one
cloud service into one card, "Lambda ×12" (a service of one resource keeps its own card). `overview` turns each box that has no box inside it into one
summary card, with its resources counted by category and its findings; the scopes stay boxes around their cards, and the resources that sit directly in a
box that has boxes inside it are a card too ("not in a module"). At both levels a line between two cards carries the number of references it stands for (×N),
and references inside a card are counted on it (`aggregate.internal`). A card that stands for several resources says which: `aggregate` holds their ids in the
detailed picture of the same options, their count, and counts by category, status and type, so a viewer can expand it. The estate is cut at
`MAX_GRAPH_NODES` only after the level is applied, so a large estate is whole at the Overview level. A comparison comes through every level: a card of
resources that changed in different ways says `changed` (`aggregate.byStatus` has the counts), and a line that stands for references that changed in different ways is amber.
`--delta` works at every level.

**Focus.** `--focus <node> [--hops 1..3]` (`focus: { node, hops }`) keeps one node, the nodes within that many references of it (a reference followed in
either direction), the references between them and the boxes around them; the footer says how many of the picture's cards are shown. The node is
an id of the picture with the same level, comparison and delta (`n12`; `a0` for a card of several resources: see `--format json`), or a label only one node has.
Ids do not change with the focus, so a viewer that draws a picture can ask for a focus on a node it drew. A focus on a node the picture does not have is a
`GraphViewError` (exit 2 in the CLI). The focus is applied after the level and the delta, so it works with both.

**Views.** `--view default|network|security` (`view`) chooses what the picture is about, and combines with `--level`, `--focus`, `--base` and `--delta` (the view is applied to the
picture the delta leaves, then the level, then the focus). `graph/v1` has no attribute values or tags, and a plain reference has no kind, so both views are read from resource types, the service table and the references the graph has. The one thing a producer can add is access: `principal` nodes (who: `account`, `role`, `user`, `group`, `service_account`, `domain`, `public`, `other`) and edges of kind `can_assume`, `can_read` or `can_write`, each of which must carry a `basis` (the code of the policy or binding behind it) and a `confidence` (`observed`, `computed` or `inferred`). Only the Security view draws them; the other views leave them out, and an access edge that ends at a module call is dropped.

- **Network** shows containment: the account (or subscription, or project), then its VPCs (VNets, VPC networks), then their subnets, then the resources placed in them. A VPC and a subnet are boxes that carry the
  resource's status and findings and say which resource they are (`resource`); every other resource is a card with the id it has in the default picture. Placement is inferred. A subnet is in the VPC it refers to, or is referred to by.
  A resource that refers to exactly one subnet is in it; one that refers to several subnets of one VPC, or to a VPC and no subnet, is in the VPC. A resource also takes the placement of the *carrier* it refers to, one step and no further: a
  network interface, a security group, a route table, an elastic IP, a database subnet group (`*_subnet_group`), so an instance is in the subnet of its network interface and a function in the VPC of its security group, while its IAM role is not placed.
  A listener takes the placement of its load balancer and a Cloud NAT that of its router, and a network security group that of the subnets an association (hidden glue) applies it to. **Gateways** (internet, NAT, VPN, transit, peering, load balancer, firewall, private endpoint, interconnect, bastion, router; the table is `networkRoleOf`)
  are drawn in a row across the top of their VPC box (`edge`), or of the account's box when they are in no VPC; so are network services that face a network (DNS, a CDN, an API front door, a global load balancer). Whatever else is in no network is
  in the box **Not in a network**, folded into one card per service (`--unplaced collapse`, the default), drawn card by card (`--unplaced show`) or left out (`--unplaced hide`; the footer counts them). A reference that ends at a VPC or a subnet is not a line
  (the nesting says it, or a line cannot end at a box); `network.contained` counts them, so every resource and every reference of the default picture is accounted for. Environment and module boxes are not drawn in this view (a card still says its environment).
  With `--delta`, a VPC and a subnet that hold something that changed are drawn around it.
- **Security** keeps the identity and security resources of the picture (the `identity` category of the service table: IAM, roles and policies, managed identities, service accounts, Key Vault, KMS, Secrets Manager, WAF, Cloud Armor, Entra ID, ...,
  and security groups, network security groups, firewall rules and policies) and the resources one reference from them, in either direction, drawn fainter (`relation: "adjacent"`). Only the references that touch an identity or security resource are drawn.
  A resource with findings is outlined in its worst severity and keeps its count; the footer says how many findings sit on resources the view leaves out. Each reference is named where the two types say what it is (`edge.kind`, written on the line): `runs-as`
  (a workload and its role, service account or managed identity), `encrypted-by`, `secret`, `protected-by` (a security group, WAF or firewall), `policy`, `member`, `grant` (a role assignment or an IAM binding), `allow` and `applied`; any other is `reference`.
  A glue resource that joins two others (an IAM policy attachment, a group membership, a Google IAM binding, a security group association) is still hidden, but its two sides are drawn to each other with the kind of the glue. The engine's typed access edges
  (`runs-as`, read, write, admin) live in the architecture model, not in `graph/v1`; the access edges above are the graph's own, and are drawn as `can-assume` (dotted), `can-read` (plain) and `can-write` (thick) lines, from a principal card (drawn only when an access line ends at it) to the card it reaches.

**Look.** Every picture is drawn in one of two themes over the same tokens, `dark` (the default) or `light` (`--theme light` on `graph` and `render`, `theme: "light"` to `renderGraphSvg`, `renderGraphDrawio` and `modelToSvg`, the `theme` input of the Action). Their colours, and the fonts, radii and card size both share, are the tokens of
[`packages/engine/src/theme.ts`](packages/engine/src/theme.ts) (`@arkwarden/diagram-engine/theme`: `THEMES.dark`, `THEMES.light`, `themeOf(name)`): in the dark theme a near-black dotted canvas, in the light one a white canvas with a faint dotted grid and white cards with hairline borders; in both, cards with an icon tile tinted by category, a bold name, one line of plain English
for what the resource is for (`roleOf(node)`, from the service table, then the category) and its type in monospace, dashed boxes with a small mark and a monospace label, and thin dashed lines with round ends. The graph and the model know what a
comparison found and what the configuration says, never whether a resource is running, so a card has no status dot; a comparison is a `+`, `-` or `~` and a colour, an access line keeps its own line style (dotted to assume, plain to read, thick to write)
as well as its words, the write line is orange, and the focused card has a ring in the colour of the text: everything else on the page is grey. Mermaid keeps its own mid-tone colours because the page it lands on may be of either colour. A viewer that places the layout itself takes its colours from the same module, and follows the page's light or dark mode with `THEMES[mode]`. The layout is the same in both themes.

**Services and icons.** Each node has a `service` id from the engine's own table of Terraform resource types (`aws_db_instance` and `aws_rds_cluster` are `aws.rds`,
`azurerm_mssql_server` is `azure.sql`, `google_container_cluster` is `gcp.gke`; 217 services: 110 AWS, 62 Azure, 45 Google Cloud, every type
ArkWarden Import can import included, which `tests/graph-services.test.ts` checks). `serviceOf(type)` returns the id, a name and a category; a type the table does not know
falls back to `<cloud>.<category>` (`aws.data`). `listServices()` lists the table, so an app can map each id to the icon it draws. The engine ships **no vendor art**:
a card shows the engine's own glyph of its category (`CATEGORY_GLYPHS`), unless the caller passes `icon: (node) => ({ href } | { symbol } | undefined)` to `layoutGraphDocument`,
`layoutGraphView` or `renderGraphSvg`; the answer is carried on the layout node (`icon`) and drawn as an `<image>` or a `<use href="#symbol">` (a symbol must be defined in the page that
inlines the SVG). An `href` is an `https:` URL, a `data:image/` URI or a path; anything else is a `TypeError`. The Overview level's cards are not asked.

**draw.io.** `--format drawio` writes an uncompressed `.drawio` file (`mxfile` XML) that opens in diagrams.net and
the desktop app. A scope, environment or module call is a container, a resource is a card inside it, and a
reference is a connector that keeps the route the SVG draws; positions are the SVG's, so the two pictures match.
Status marks (`+`, `-`, `~`) and finding counts are in the card text, and the footer notes are text boxes.
Every label is plain text, never HTML, and the file carries only what the picture shows. Ids are `g<n>`, `n<n>`
and `e<n>` in the order of the picture, so the same estate gives the same bytes. The SVG's legend and
finding markers become words in the text; a removed card is struck through and dashed. A card whose service draw.io has a shape for carries that
shape's name (draw.io's own AWS 19, Azure 2 and Google Cloud 3 libraries; `drawioIconStyle(service)`) in a small cell inside it, and draw.io draws it from its own library:
the file holds no art. A service draw.io has no shape for keeps the plain card.

In code, import `@arkwarden/diagram-engine/graph`: `parseGraphDocument`, `projectGraph(doc, { view, unplaced, level, focus, base, delta, findings, ... })` (a view
model), `renderGraphSvg(view, { aspect, icon })`, `renderGraphDrawio(view)`, `renderGraphMermaid(view)`, `layoutGraphDocument(doc, options)` (the picture as
`diagram.graph-layout/v3` data), `serviceOf(type)` and `diffGraphs(base, head)`.

## Schemas

[`schemas/model.v1.schema.json`](schemas/model.v1.schema.json) and
[`schemas/receipt.v5.schema.json`](schemas/receipt.v5.schema.json) describe the documents the CLI and
the Action read and write. [`schemas/diagram-bundle-v1.schema.json`](schemas/diagram-bundle-v1.schema.json) describes the bundle the Action
uploads to a control plane (written by hand, since the Action owns it), and
[`schemas/graph-layout.v3.schema.json`](schemas/graph-layout.v3.schema.json) the layout (`layoutGraphDocument`) a viewer that places the picture itself reads.
The `graph/v1` document `graph` reads is described by the vendored
[`schemas/vendor/arkwarden-import/graph-v1.schema.json`](schemas/vendor/arkwarden-import/graph-v1.schema.json).
[`schemas/receipt.v4.schema.json`](schemas/receipt.v4.schema.json), [`v3`](schemas/receipt.v3.schema.json) and [`v2`](schemas/receipt.v2.schema.json) stay for the receipts issued before
v5: they keep verifying, by the content hash they were signed under, and the schema id in a receipt picks which one is used.
A v5 content hash also covers the access levels and flag reasons in the model; an older one does not, and verification says so. A v4 or v5 signature covers the whole receipt (the approver, approval time, explanation, omitted list, SBOM and provenance as well as the content hash); an older one covers the hash only, so `arkwarden-diagram verify` also requires `receipt.json.sig` for those.
The content hash is spelled out in the schema (JSON canonical form, code-unit order, so it is the same on every machine). They are Apache-2.0, so a tool can build against the formats without taking
on the AGPL, and they are generated (`npm run schemas:gen`), not hand-written.

## Scripts

| Script | What it does |
| --- | --- |
| `npm test` | Unit tests (the node built-in runner, `tests/**/*.test.ts`) |
| `npm run test:coverage` | The same suite under c8, with floors for the engine and CLI |
| `npm run typecheck:all` | `tsc` over the tests and scripts, the engine, the CLI and the Action |
| `npm run lint:ci` / `lint:ox` | Biome / oxlint |
| `npm run check:imports` | Import rules (dependency-cruiser) and the engine-reads-no-environment check |
| `npm run knip` | Unused files, exports and dependencies |
| `npm run build:packages` | Bundle the CLI (`packages/cli/dist/arkwarden-diagram.mjs`) and build the engine library (`packages/engine/dist`) |
| `npm run build:action` | Rebuild the committed Action bundle (`action/dist/index.mjs`) |
| `npm run schemas:gen` / `schemas:check` | Write / verify `schemas/*.schema.json` |
| `npm run validate:emit` | The generated-Terraform gate: `fmt`, `validate`, tflint, trivy and checkov over every brief and template, then ArkWarden Refactor's assess |
| `npm run check:modules` | Check every pinned module call against its published interface |
| `npm run refresh:providers` | Refresh the pinned provider and module versions the emitter writes (patch and minor releases on the major each is on; `refresh-pins.yml` runs it weekly and opens a pull request) |

Biome handles linting only (its formatter is off): match the surrounding style by hand.

## Contributing and security

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the workflow and [`SECURITY.md`](SECURITY.md) for
responsible disclosure.

## Trade marks

ArkWarden™ is a trade mark of ArkWarden Ltd. Terraform is a trademark of HashiCorp, Inc. OpenTofu is a trademark of The Linux Foundation. AWS is a trademark of Amazon.com, Inc. or its affiliates. Azure is a trademark of Microsoft Corporation. Google Cloud is a trademark of Google LLC. GitHub is a trademark of GitHub, Inc. Other names are trademarks of their owners. ArkWarden is not affiliated with, endorsed by or sponsored by any of them; their names are used only to say what the software works with.
