import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import ts from "typescript";

// The bot builds as CommonJS. vet402 ships only an ESM "import" export, so the
// compiled code must still be able to load it. Compile esm-import.ts the same
// way tsc does, then load vet402/buyer through it in a plain node process.
const out = path.join(__dirname, ".esm-import.compiled.cjs");

afterAll(() => fs.rmSync(out, { force: true }));

function runNode(code: string) {
  return spawnSync(process.execPath, ["-e", code], { cwd: path.resolve(__dirname, "../../.."), encoding: "utf8" });
}

test("compiled esmImport loads the ESM-only vet402/buyer from CommonJS", () => {
  const src = fs.readFileSync(path.join(__dirname, "esm-import.ts"), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  fs.writeFileSync(out, js.outputText);

  const r = runNode(
    `require(${JSON.stringify(out)}).esmImport("vet402/buyer").then((m) => console.log(typeof m.payOrRefuse))`,
  );
  expect(r.stderr).toBe("");
  expect(r.stdout.trim()).toBe("function");
});

test("a plain require of vet402/buyer fails, which is why esmImport exists", () => {
  const r = runNode(`try { require("vet402/buyer"); console.log("loaded") } catch (e) { console.log(e.code) }`);
  expect(r.stdout.trim()).toBe("ERR_PACKAGE_PATH_NOT_EXPORTED");
});

test("every runtime load of vet402 goes through esmImport", () => {
  const root = path.resolve(__dirname, "../..");
  const files = [
    "protocols/x402/vet402-pay-or-refuse.ts",
    "protocols/vet402/vet402-check-url.ts",
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    // tsc compiles `await import("vet402...")` to require(), which fails at runtime.
    expect(src).not.toMatch(/await import\(\s*["'](@vet402\/sdk|vet402)[^"']*["']\s*\)/);
    expect(src).toMatch(/esmImport</);
  }
});
