// Ambient typings for dependencies that ship none (or need Vite query suffixes).

// Vite emits the file as a static asset and returns its URL.
declare module "pdfjs-dist/build/pdf.worker.min.mjs?url" {
  const url: string;
  export default url;
}

// mammoth ships no TypeScript declarations; only the API we use is typed.
declare module "mammoth" {
  export function extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
}