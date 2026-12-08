// unpdf ships ESM-only type declarations (index.d.mts), which TypeScript cannot
// resolve under this project's CommonJS/node10 module resolution. The runtime
// require() works on Node 22, so declare the two functions we use here.
declare module "unpdf" {
  export function getDocumentProxy(
    data: Uint8Array,
    parameters?: Record<string, unknown>,
  ): Promise<any>;

  export function getResolvedPDFJS(): Promise<any>;
}
