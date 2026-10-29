import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Lets plain Node scripts (the demo seed) load the app's TypeScript modules:
 *
 * - `@/…` is mapped to `src/…`, the alias tsconfig and Vitest already use;
 * - extensionless relative imports (`./enums`, as TypeScript and the generated
 *   Prisma client write them) get their `.ts` extension back.
 *
 * Next.js and Vitest do both of these themselves; a standalone script does not.
 */
const SRC = path.resolve(import.meta.dirname, "..", "src");

const isFile = (candidate) =>
  statSync(candidate, { throwIfNoEntry: false })?.isFile() ?? false;

function basePath(specifier, parentURL) {
  if (specifier.startsWith("@/")) return path.join(SRC, specifier.slice(2));
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    parentURL?.startsWith("file:")
  ) {
    return path.resolve(path.dirname(fileURLToPath(parentURL)), specifier);
  }
  return null;
}

export function resolve(specifier, context, nextResolve) {
  const base = basePath(specifier, context.parentURL);
  if (base) {
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, "index.ts"),
      path.join(base, "index.tsx"),
    ]) {
      if (isFile(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }
  return nextResolve(specifier, context);
}
