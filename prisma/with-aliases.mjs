import { register } from "node:module";

// Loaded through `node --import`, so the resolver below is in place before the
// seed script (and the app modules it pulls in) are loaded.
register("./alias-hooks.mjs", import.meta.url);
