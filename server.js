#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { bootstrapProductionServer } = require("./production-bootstrap.cjs");
const { runGrowthBootstrap } = require("./growth-bootstrap.cjs");

process.env.NODE_ENV = "production";
process.chdir(__dirname);

bootstrapProductionServer()
  .then((result) => runGrowthBootstrap(result.databasePath))
  .then(() => {
    require(path.join(__dirname, "server-next.js"));
  })
  .catch((error) => {
    console.error("[VILASENTO_STARTUP_ABORTED] Application was not started.");
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  });
