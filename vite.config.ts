import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ command, mode }) => {
  // Vite only exposes VITE_* values to app code. Load the rest of .env (such as
  // GEMINI_API_KEY) into process.env for server code. Real env vars take priority.
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ""))) {
    process.env[key] ??= value;
  }

  return {
    server: { host: "127.0.0.1", port: 8080 },
    resolve: {
      tsconfigPaths: true,
      dedupe: ["react", "react-dom", "@tanstack/react-query", "@tanstack/react-router"],
    },
    plugins: [
      tailwindcss(),
      // src/server.ts is our SSR error wrapper.
      tanstackStart({ server: { entry: "server" } }),
      ...(command === "build" ? [nitro()] : []),
      viteReact(),
    ],
  };
});
