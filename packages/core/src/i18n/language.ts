import { z } from "zod";
import { pick as pickAcceptLanguage } from "accept-language-parser";

export const SUPPORTED_LANGUAGES = ["pl-PL", "en-GB"] as const;

export const LocaleCodeSchema = z.enum(SUPPORTED_LANGUAGES);

export type LocaleCode = z.infer<typeof LocaleCodeSchema>;

export const LocaleCode = {
  PlPl: "pl-PL",
  EnGb: "en-GB",
} as const satisfies Record<string, LocaleCode>;

export const DEFAULT_LANGUAGE = "pl-PL" as const;

export function parseAcceptLanguage(header: string | undefined): LocaleCode {
  if (!header) return DEFAULT_LANGUAGE;
  const match = pickAcceptLanguage([...SUPPORTED_LANGUAGES], header, {
    loose: true,
  });
  return (match as LocaleCode | null) ?? DEFAULT_LANGUAGE;
}

export function acceptLanguageFromHeaders(
  headers: Record<string, string | undefined> | undefined,
): LocaleCode {
  if (!headers) return DEFAULT_LANGUAGE;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "accept-language") {
      return parseAcceptLanguage(headers[key]);
    }
  }
  return DEFAULT_LANGUAGE;
}

export const TranslationsSchema = z
  .record(LocaleCodeSchema, z.string().min(1))
  .refine((t) => Boolean(t[DEFAULT_LANGUAGE]), {
    message: `translations must include the default language (${DEFAULT_LANGUAGE})`,
  })
  .transform(
    (t) =>
      t as Partial<Record<LocaleCode, string>> &
        Record<typeof DEFAULT_LANGUAGE, string>,
  );

export type Translations = z.infer<typeof TranslationsSchema>;

export function pickTranslation(
  translations: Partial<Record<LocaleCode, string>>,
  lang: LocaleCode,
): string {
  if (translations[lang]) return translations[lang]!;
  if (translations[DEFAULT_LANGUAGE]) return translations[DEFAULT_LANGUAGE]!;
  const first = Object.values(translations).find((v) => v);
  return first ?? "";
}
