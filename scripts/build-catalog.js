#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "node:fs";
import { buildCatalog } from "../dist/index.js";

const directory = new URL("../catalogs/lark-card/v1_0/", import.meta.url);
mkdirSync(directory, { recursive: true });
writeFileSync(new URL("catalog.json", directory), `${JSON.stringify(buildCatalog(), null, 2)}\n`);
