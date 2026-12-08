// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Draw an existing estate from ArkWarden Import's `graph/v1` document, as an SVG, a draw.io file or a Mermaid
 * flowchart, optionally against an earlier graph and with findings laid over it. Pure and
 * deterministic: the same document gives the same bytes, in whatever order it lists its
 * nodes. `layoutGraphDocument` / `layoutGraphView` return the picture as plain data
 * (`diagram.graph-layout/v3`: rectangles, routes, badges) for a viewer that draws it itself;
 * the SVG is drawn from it. `level` (overview, services, detailed) and `focus` choose how much is drawn, and `view` (default, network, security) what it is about; `icon` lets a caller that
 * has the clouds' icons put them on the cards (the engine ships none). A document that says who can reach what (principal nodes and
 * `can_assume`, `can_read` and `can_write` edges) has them drawn in the `security` view alone, as `can-assume`, `can-read` and `can-write` lines. `serviceOf` maps a Terraform type to a service id.
 * See AGENTS.md's "Graph rendering".
 */

export { type GraphDiff, diffGraphs } from "./graph/diff.ts";
export {
  type GraphFinding,
  type Severity,
  findingsFromOcsf,
  findingsFromReview,
  parseFindings,
  SEVERITIES,
} from "./graph/findings.ts";
export { DEFAULT_GLUE, type GlueRule } from "./graph/glue.ts";
export { CATEGORY_GLYPHS, GROUP_GLYPHS, glyphOf } from "./graph/glyphs.ts";
export { roleOf } from "./graph/roles.ts";
export type { IconQuery, IconRef, IconResolver } from "./graph/icons.ts";
export { DEFAULT_ASPECT, type LayoutOptions as GraphLayoutOptions, MAX_ASPECT, MIN_ASPECT } from "./graph/layout.ts";
export { renderGraphDrawio } from "./graph/drawio.ts";
export { drawioIconStyle } from "./graph/drawio-shapes.ts";
export { GraphViewError } from "./graph/levels.ts";
export {
  GRAPH_LAYOUT_SCHEMA,
  type GraphLayoutView,
  graphLayoutSchema,
  type LayoutEdge,
  type LayoutGroup,
  type LayoutNode,
  layoutGraphDocument,
  layoutGraphView,
  type LayoutViewOptions,
} from "./graph/layout-view.ts";
export { renderGraphMermaid } from "./graph/mermaid.ts";
export { networkRoleOf } from "./graph/network.ts";
export { MAX_GRAPH_NODES, type ProjectOptions, projectGraph } from "./graph/project.ts";
export {
  ACCESS_BASES,
  ACCESS_CONFIDENCES,
  type GraphDocument,
  GraphDocumentError,
  graphDocumentSchema,
  parseGraphDocument,
  PRINCIPAL_KINDS,
} from "./graph/schema.ts";
export {
  categoryOfType,
  GRAPH_CATEGORIES,
  listServices,
  providerOfType,
  type ServiceInfo,
  serviceById,
  serviceLabel,
  serviceOf,
} from "./graph/services.ts";
export { accessStyle, edgeLine, groupStyle, renderGraphSvg } from "./graph/svg.ts";
export {
  ACCESS_EDGE_KINDS,
  type AccessBasis,
  type AccessConfidence,
  type AccessEdgeKind,
  EDGE_KINDS,
  type EdgeKind,
  type FocusOptions,
  GATEWAY_KINDS,
  type GatewayKind,
  GRAPH_LEVELS,
  GRAPH_VIEWS,
  type GraphCategory,
  type GraphLevel,
  type GraphView,
  type GraphViewKind,
  MAX_FOCUS_HOPS,
  type PrincipalKind,
  UNPLACED_MODES,
  type UnplacedMode,
  type ViewAggregate,
  type ViewEdge,
  type ViewGroup,
  type ViewNode,
} from "./graph/view.ts";
