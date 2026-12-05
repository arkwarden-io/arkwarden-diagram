# Vendored schemas

`graph-v1.schema.json` is ArkWarden Import's `graph/v1` document, copied unchanged from
`schemas/graph-v1.schema.json` of the ArkWarden Import repository at commit `6988dfa4`
(`feat(export): let a graph node name the root it was generated in`).
It is Apache-2.0, like the schemas ArkWarden Diagram publishes itself.

`arkwarden-diagram graph` and `@arkwarden/diagram-engine/graph` read documents written against it. The
zod schema in `packages/engine/src/graph/schema.ts` mirrors it, and
`tests/graph.test.ts` validates the same documents against both. To update, copy the
new file over this one and change the commit above.
