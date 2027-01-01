import { createContext, useContext, useRef } from "react";
import { shallowEqual } from "@mantine/hooks";
import { ENGLISH, createLanguage } from "../texts";
import type { FilefeedTexts, Language } from "../texts";

export const LanguageContext = createContext<Language>(ENGLISH);

/** The texts of the importer around this component. */
export const useLanguage = (): Language => useContext(LanguageContext);

export interface LanguageProps {
  /**
   * Texts to show in place of the English ones, also in the messages of the
   * rules. What is left out stays English. `defaultTexts` has all the names.
   * Keep a text that is a function outside your component: a new function on
   * every render is a new text. Messages that are on the rows already change
   * when a row is checked again.
   */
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
