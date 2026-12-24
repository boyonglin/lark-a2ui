#!/usr/bin/env node

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildCatalog,
  formatValidationIssues,
  instantiateTemplate,
  renderSurface,
  SurfaceStore,
  validateA2uiMessages,
  validateTemplate,
} from "../runtime/v1_0/index.js";

const USAGE = `Usage: node a2ui.js <command>

  catalog                         Print the component catalog
  list <directory>                List saved templates and their parameters
  check <file>                    Validate a template or an array of A2UI messages
  render <template> [data file]   Print the Lark card. Uses the sample data by default`;

const commands = {
  catalog: { args: [0, 0], run: () => print(buildCatalog()) },
  list: { args: [1, 1], run: list },
  check: { args: [1, 1], run: check },
  render: { args: [1, 2], run: render },
};

const [name, ...args] = process.argv.slice(2);
if (name === "--help" || name === "-h") {
  console.log(USAGE);
} else {
  const command = name !== undefined && Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (command === undefined || args.length < command.args[0] || args.length > command.args[1]) {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    try {
      command.run(...args);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}

function list(directory) {
  const files = readdirSync(directory).filter((file) => file.endsWith(".json"));
  print(
    files.flatMap((file) => {
      try {
        const { name, description, parameters } = readTemplate(join(directory, file));
        return [{ file, name, description, parameters }];
      } catch (error) {
        console.error(`Skipped: ${error.message}`);
        return [];
      }
    }),
  );
}

function check(path) {
  const input = readJson(path);
  const result = Array.isArray(input) ? validateA2uiMessages(input) : validateTemplate(input);
  if (result.issues.length > 0) {
    console.error(formatValidationIssues(result.issues));
  }
  if (!result.ok) {
    throw new Error(`${path} is not valid`);
  }
  console.log(`${path} is valid`);
}

function render(templatePath, dataPath) {
  const template = readTemplate(templatePath);
  const data = dataPath === undefined ? template.sampleData : readJson(dataPath);
  const store = new SurfaceStore();
  store.applyMessages(instantiateTemplate(template, { surfaceId: template.name, data }));
  print(renderSurface(store.getSurface(template.name)).card);
}

function readTemplate(path) {
  const template = readJson(path);
  const { ok, issues } = validateTemplate(template);
  if (!ok) {
    throw new Error(`${path} is not a valid template:\n${formatValidationIssues(issues)}`);
  }
  return template;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`Cannot read ${path}: ${cause.message}`, { cause });
  }
}

function print(value) {
  console.log(JSON.stringify(value, null, 2));
}
