#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { bootstrapProductionServer } = require("./production-bootstrap.cjs");
const { runGrowthBootstrap } = require("./growth-bootstrap.cjs");
const { bootstrapMarketingSchema } = require("./marketing-bootstrap.cjs");

process.env.NODE_ENV = "production";
process.chdir(__dirname);

bootstrapProductionServer()
  .then(async (result) => {
    await runGrowthBootstrap(result.databasePath);
    await bootstrapMarketingSchema(result.databasePath).catch((error) => {
      // Marketing is an optional admin module: never take the public site down
      // when CRM schema migration is blocked. The failure remains explicit in logs.
      console.error(
        "[MARKETING_BOOTSTRAP] CRM unavailable; main site will continue:",
        error && error.stack ? error.stack : error
      );
    });
    return result;
  })
  .then(() => {
    require(path.join(__dirname, "server-next.js"));
  })
  .catch((error) => {
    console.error("[VILASENTO_STARTUP_ABORTED] Application was not started.");
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  });
