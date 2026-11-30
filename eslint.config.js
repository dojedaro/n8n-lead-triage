import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/", ".scratch/", "workflows/"] },
  js.configs.recommended,
  {
    // src/ runs inside n8n Code nodes (pasted in by the build script), so it
    // must not lean on Node or browser globals.
    files: ["src/**/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: {} },
  },
  {
    files: ["scripts/**/*.mjs", "eval/**/*.mjs", "sink/**/*.mjs", "test/**/*.js", "*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node } },
  },
];
