/** UI language codes + labels (Login buttons & App header select). */
export const UI_LANGUAGES = [
  { code: "zh-TW", label: "繁體中文" },
  { code: "zh-CN", label: "简体中文" },
  { code: "en-US", label: "English" },
  { code: "ja-JP", label: "日本語" },
  { code: "de-DE", label: "Deutsch" },
  { code: "ko-KR", label: "한국어" },
  { code: "nl-NL", label: "Nederlands" },
] as const;

export type AppLanguage = (typeof UI_LANGUAGES)[number]["code"];

export const SUPPORTED_LANGUAGES: AppLanguage[] = UI_LANGUAGES.map((x) => x.code);
