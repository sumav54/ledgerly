import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

// Gemini through Google's OpenAI-compatible endpoint, using your own API key.
// Server-only: never give GEMINI_API_KEY a VITE_ prefix.
export function getGeminiModel() {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY. Add it to .env and restart the server.");

  const provider = createOpenAICompatible({
    name: "gemini",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey,
    supportsStructuredOutputs: true,
  });

  return provider(process.env["GEMINI_MODEL"] || "gemini-3.8-flash");
}
