import express from "express";
import fs from "node:fs";
import path from "node:path";
import {
  benchCommand,
  checkSource,
  emitHeaderCommand,
  emitIrCommand,
  emitRustCommand,
  fmtCommand,
  replayCommand,
  runCommand,
  testSource,
} from "./src/aerotick/cli.js";

const app = express();
app.use(express.json({ limit: "2mb" }));

const EXAMPLES_DIR = path.resolve(process.cwd(), "examples");
const PUBLIC_DIR = path.resolve(process.cwd(), "public");

app.get("/api/examples", (_req, res) => {
  try {
    const files = fs
      .readdirSync(EXAMPLES_DIR)
      .filter((f) => f.endsWith(".aero"))
      .sort();
    res.json({ success: true, files });
  } catch (err) {
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

app.post("/api/example", (req, res) => {
  const rawName = typeof req.body?.filename === "string" ? req.body.filename : "";
  const safeName = path.basename(rawName);
  if (!safeName || !safeName.endsWith(".aero")) {
    res.status(400).json({ success: false, output: "Invalid example filename." });
    return;
  }
  const fullPath = path.join(EXAMPLES_DIR, safeName);
  try {
    const content = fs.readFileSync(fullPath, "utf8");
    res.json({ success: true, output: content });
  } catch (err) {
    res.status(404).json({ success: false, output: `Failed to load examples/${safeName}: ${(err as Error).message}` });
  }
});

app.post("/api/execute", (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code : "";
  const command = typeof req.body?.command === "string" ? req.body.command : "check";
  const filenameRaw = typeof req.body?.filename === "string" ? req.body.filename : "studio_workspace.aero";
  const filename = path.basename(filenameRaw) || "studio_workspace.aero";
  const jit = Boolean(req.body?.jit);
  const llvm = Boolean(req.body?.llvm);
  const fixed64 = Boolean(req.body?.fixed64);
  const ticks = Number(req.body?.ticks ?? 1000);
  const entities = Number(req.body?.entities ?? 64);
  const dt = Number(req.body?.dt ?? 0.01);

  switch (command) {
    case "check":
      res.json(checkSource(filename, code));
      return;
    case "test":
      res.json(testSource(filename, code));
      return;
    case "emit-ir":
      res.json(emitIrCommand(filename, code, llvm));
      return;
    case "emit-header":
      res.json(emitHeaderCommand(filename, code));
      return;
    case "emit-rust":
      res.json(emitRustCommand(filename, code));
      return;
    case "run":
      res.json(runCommand(filename, code, { ticks, entities, dt, fixed64, jit }));
      return;
    case "bench":
      res.json(benchCommand(filename, code, { ticks, entities, dt }));
      return;
    case "replay":
      res.json(replayCommand(filename, code, { ticks, entities, dt }));
      return;
    case "fmt":
      res.json(fmtCommand(code));
      return;
    default:
      res.status(400).json({ success: false, output: `Unsupported command: ${command}` });
  }
});

app.use(express.static(PUBLIC_DIR));

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`AeroTick Studio v2.0 running on http://0.0.0.0:${port}`);
});
