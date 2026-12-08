// Modified in this fork to add the vet402 pre-payment check (see README).
//
// vet402 and @vet402/sdk ship only an ESM "import" export. This bot builds as
// CommonJS, and tsc rewrites `await import(x)` into `require(x)`, which Node
// cannot resolve for an import-only package. Building the import through
// Function keeps it a real dynamic import at runtime.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const nativeImport = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<unknown>;

export async function esmImport<T>(specifier: string): Promise<T> {
  return (await nativeImport(specifier)) as T;
}
