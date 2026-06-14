import type { StorybookConfig } from "@storybook/react-vite";
import { resolve } from "path";
import react from "@vitejs/plugin-react";
import type { UserConfig } from "vite";

const config: StorybookConfig = {
  stories: [
    "../stories/**/*.mdx",
    "../stories/**/*.stories.@(js|jsx|mjs|ts|tsx)",
    "../features/**/*.stories.@(js|jsx|mjs|ts|tsx)",
    "../components/**/*.stories.@(js|jsx|mjs|ts|tsx)",
  ],
  addons: ["@storybook/addon-essentials", "@storybook/addon-interactions", "msw-storybook-addon"],
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  staticDirs: ["../public"],
  async viteFinal(cfg: UserConfig) {
    cfg.resolve = cfg.resolve ?? {};
    cfg.resolve.alias = {
      ...(cfg.resolve.alias as Record<string, string>),
      "@": resolve(__dirname, ".."),
    };
    // Ensure the automatic JSX runtime (react/jsx-runtime) is used for all TSX
    // files. Without this, Vite falls back to esbuild's classic transform which
    // emits React.createElement() without React in scope.
    const hasReactPlugin = (cfg.plugins ?? []).some(
      (p) =>
        p &&
        typeof p === "object" &&
        !Array.isArray(p) &&
        "name" in p &&
        (p as { name: string }).name === "vite:react-babel"
    );
    if (!hasReactPlugin) {
      cfg.plugins = [react(), ...(cfg.plugins ?? [])];
    }
    return cfg;
  },
};

export default config;
