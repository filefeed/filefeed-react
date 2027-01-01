import { createContext, useContext, useRef } from "react";
import { shallowEqual } from "@mantine/hooks";
import { ENGLISH, createLanguage } from "../texts";
import type { FilefeedTexts, Language } from "../texts";

export const LanguageContext = createContext<Language>(ENGLISH);

/** The texts of the importer around this component. */
export const useLanguage = (): Language => useContext(LanguageContext);

export interface LanguageProps {
  /** Texts to show in place of the English ones. What is left out stays English. See `defaultTexts` for the names. */
  texts?: Partial<FilefeedTexts>;
  /** A BCP 47 language tag such as `"de-DE"`, for the format of numbers. Default `"en-US"`. */
  locale?: string;
}

/**
 * The language of the props. It only changes when a text does, so that an
 * inline `texts` object does not make the rows go through validation again.
 */
export function useLanguageOf({ texts, locale }: LanguageProps): Language {
  const ref = useRef<(LanguageProps & { language: Language }) | null>(null);
  if (!ref.current || ref.current.locale !== locale || !shallowEqual(ref.current.texts ?? {}, texts ?? {})) {
    ref.current = { texts, locale, language: createLanguage(texts, locale) };
  }
  return ref.current.language;
}
