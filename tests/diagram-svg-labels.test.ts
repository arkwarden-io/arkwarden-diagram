// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { modelToSvg } from "@arkwarden/diagram-engine/diagram-svg";
import { layoutPositions, NODE_HEIGHT, NODE_WIDTH } from "@arkwarden/diagram-engine/layout";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";

const LAMBDA = `
resource "aws_iam_role" "fn" {
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "p" {
  role   = aws_iam_role.fn.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "s3:GetObject", Resource = "*" }] })
}
resource "aws_lambda_function" "f" {
  role = aws_iam_role.fn.arn
}
`;

type Box = { x: number; y: number; width: number; height: number };

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("the labels on the lines of a model picture", () => {
  for (const theme of ["dark", "light"] as const) {
    it(`cover neither each other nor a card (${theme})`, () => {
      const parsed = parseTerraform(LAMBDA);
      assert.ok(parsed.ok);
      const svg = modelToSvg(parsed.model, { theme });
      const pills = [...svg.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="(\d+)" height="18" rx="9"/g)].map(([, x, y, width]) => ({ x: Number(x), y: Number(y), width: Number(width), height: 18 }));
      const cards = [...layoutPositions(parsed.model).values()].map((p) => ({ ...p, width: NODE_WIDTH, height: NODE_HEIGHT }));
      assert.equal(pills.length, parsed.model.edges.filter((e) => e.access).length);
      for (const [i, pill] of pills.entries()) {
        for (const other of [...pills.slice(i + 1), ...cards]) assert.ok(!overlaps(pill, other), `${JSON.stringify(pill)} covers ${JSON.stringify(other)}`);
      }
      assert.equal(modelToSvg(parsed.model, { theme }), svg);
    });
  }
});
