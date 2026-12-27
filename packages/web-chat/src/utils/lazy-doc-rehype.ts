/**
 * Dynamically lazy-loads `rehype-raw` (including `parse5` HTML5 parser) and
 * `rehype-sanitize` ONLY when document preview mode (`allowHtml === true`) is
 * actually rendered. Regular chat messages never download or parse this chunk.
 */

let cachedDocRehypePlugins: unknown[] | null = null;
let inflightLoad: Promise<unknown[]> | null = null;

export function getDocRehypePluginsSync(): unknown[] | null {
  return cachedDocRehypePlugins;
}

export function loadDocRehypePlugins(): Promise<unknown[]> {
  if (cachedDocRehypePlugins) {
    return Promise.resolve(cachedDocRehypePlugins);
  }
  if (!inflightLoad) {
    inflightLoad = Promise.all([
      import("rehype-raw"),
      import("rehype-sanitize"),
    ])
      .then(([rawMod, sanitizeMod]) => {
        const rehypeRaw = rawMod.default;
        const rehypeSanitize = sanitizeMod.default;
        const defaultSchema = sanitizeMod.defaultSchema;
        const docSanitizeSchema = {
          ...defaultSchema,
          protocols: {
            ...defaultSchema.protocols,
            href: [...(defaultSchema.protocols?.href || []), "file"],
            src: [...(defaultSchema.protocols?.src || []), "file"],
          },
        };
        cachedDocRehypePlugins = [
          rehypeRaw,
          [rehypeSanitize, docSanitizeSchema],
        ];
        return cachedDocRehypePlugins;
      })
      .catch((err) => {
        inflightLoad = null;
        throw err;
      });
  }
  return inflightLoad;
}
