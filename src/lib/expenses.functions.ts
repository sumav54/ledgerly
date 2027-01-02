import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { detectExplicitPayer } from "@/lib/debts";
import {
  APICallError,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  RetryError,
  generateText,
  type ModelMessage,
} from "ai";
import { z } from "zod";

export const CATEGORIES = [
  "Food & Drink",
  "Transport",
  "Groceries",
  "Shopping",
  "Bills & Utilities",
  "Entertainment",
  "Health",
  "Travel",
  "Other",
] as const;

const parsedSchema = z.object({
  amount: z.number(),
  category: z.string(),
  merchant: z.string().nullable(),
  note: z.string().nullable(),
  items: z.array(z.string()),
  date: z.string().nullable(),
  participants: z.array(z.string()),
  payer_name: z.string().nullable(),
  payer_type: z.enum(["me", "other", "unknown"]),
  roast: z.string(),
});

export type ParsedExpense = z.infer<typeof parsedSchema> & {
  rawInput?: string;
  dueDate?: string | null;
  detectedPayerType?: "me" | "other" | "unknown";
  detectedPayerName?: string | null;
};

const SYSTEM = `You convert English expense descriptions and receipts into structured data.
Rules:
- amount is the total spent, as a plain number (no currency symbol). Currency is Indian rupees.
- category must be exactly one of: ${CATEGORIES.join(", ")}.
- merchant is the place or shop name if mentioned, otherwise null.
- note is a short 2-6 word description of the expense.
- items is a short list of purchased items. Use an empty array if no items can be identified.
- date is the transaction date in YYYY-MM-DD format, or null if it is not stated or visible.
- participants lists other people involved, by first name, excluding the user. Empty array if it was not shared.
- payer_type is "me" only when the user clearly says they paid, "other" when another person clearly paid or bought the items, and "unknown" when no payer is clear.
- payer_name is "You" when payer_type is "me", the other person's name when known, and null when it is unknown or only a pronoun such as he, she, or they is given. Never guess a person's name.
- Treat "I paid", "paid by me", and "my payment" as payer_type "me". Treat "he paid", "she paid", "they paid", "he bought", "she bought", and "<person name> paid/bought" as payer_type "other".
- When payer_type is "other", do not treat the bill as shared; participants may still be listed but the app will record the full amount as owed by the user to the payer.
- roast is one brief, friendly English sentence (max 16 words) about this expense. Keep it lighthearted and respectful. Never use slurs or make fun of someone's body or finances.
Keep every field short. Never invent people, dates, or merchants that are not implied by the input.`;

function normalizeExpenseDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

async function runParse(messages: ModelMessage[]): Promise<ParsedExpense> {
  const { getGeminiModel } = await import("./ai-model.server");
  const model = getGeminiModel();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
  const userText = messages
    .filter((message) => message.role === "user")
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .join(" ");
  const explicitPayer = detectExplicitPayer(userText);

  try {
    const result = await generateText({
      model,
      system: `${SYSTEM}\nToday's date is ${today}. Resolve relative dates using this date.`,
      messages,
      output: Output.object({ schema: parsedSchema }),
    });
    const parsed = await result.output;
    const payerType = explicitPayer?.payer_type ?? parsed.payer_type;
    const payerName = explicitPayer ? explicitPayer.payer_name : parsed.payer_name?.trim() || null;
    const anonymousPronouns = new Set(["he", "she", "they", "him", "her", "them"]);
    return {
      ...parsed,
      amount: Math.max(0, Number(parsed.amount) || 0),
      category: (CATEGORIES as readonly string[]).includes(parsed.category)
        ? parsed.category
        : "Other",
      items: parsed.items
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 30),
      date: normalizeExpenseDate(parsed.date),
      participants: parsed.participants
        .slice(0, 8)
        .map((p) => p.trim())
        .filter(Boolean),
      payer_type: payerType,
      payer_name:
        payerType === "me"
          ? "You"
          : payerType === "other" && payerName && !anonymousPronouns.has(payerName.toLowerCase())
            ? payerName
            : null,
      roast: (parsed.roast || "").trim().slice(0, 140),
    };
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error)) {
      throw new Error("Could not read that expense. Try rephrasing it.");
    }
    if (NoOutputGeneratedError.isInstance(error)) {
      throw new Error(
        "Gemini returned no output. Check the configured model and API key, then try again.",
        { cause: error },
      );
    }
    const apiError = APICallError.isInstance(error)
      ? error
      : RetryError.isInstance(error) && APICallError.isInstance(error.lastError)
        ? error.lastError
        : null;
    if (apiError) {
      console.error("[Gemini] API request failed", {
        statusCode: apiError.statusCode,
        message: apiError.message,
        responseBody: apiError.responseBody?.slice(0, 1_000),
      });
      if (apiError.statusCode === 401 || apiError.statusCode === 403) {
        throw new Error(
          "Gemini rejected the API key or the project is not authorized. Check the key and Gemini API access.",
        );
      }
      if (apiError.statusCode === 429) {
        throw new Error(
          "Gemini rate limit or quota reached. Check your AI Studio usage and try again later.",
        );
      }
      throw new Error(
        `Gemini request failed${apiError.statusCode ? ` (HTTP ${apiError.statusCode})` : ""}. Check the server terminal for details.`,
      );
    }
    throw error;
  }
}

export const parseExpenseText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ text: z.string().min(1).max(500) }).parse(input))
  .handler(async ({ data }) => {
    const parsed = await runParse([{ role: "user", content: data.text }]);
    return { ...parsed, rawInput: data.text };
  });

export const parseExpenseReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        imageDataUrl: z.string().min(16),
        mediaType: z.string().min(3),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const parsed = await runParse([
      {
        role: "user",
        content: [
          {
            type: "text",
            text: 'Extract the total amount, purchased items, merchant, transaction date, short note, and best matching category. Set payer_type to "unknown" and payer_name to null unless the receipt clearly identifies the person who paid. Use an empty participants array and write a brief, friendly English comment.',
          },
          { type: "image", image: data.imageDataUrl, mediaType: data.mediaType },
        ],
      },
    ]);
    return { ...parsed, rawInput: "Receipt scan" };
  });
