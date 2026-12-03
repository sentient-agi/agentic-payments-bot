// `vet402/buyer` is an ESM subpath export. This repo's tsconfig uses
// moduleResolution "node" (the default for `"module": "commonjs"`), which
// does not read that export map. Runtime still loads it with dynamic import().
declare module "vet402/buyer" {
  export { payOrRefuse, type PayOrRefuseResult, type PayerAccount } from "@vet402/sdk";
}
